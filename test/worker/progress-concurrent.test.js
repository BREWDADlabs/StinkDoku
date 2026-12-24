// Two overlapping PUT /progress must not lose either: the write is conditional on the copy it was made from.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { putProgressRoute } from '../../src/worker/progress.js';

const BASE = 'https://example.com/api/v1';
let n = 0;
const mk = () => createDevice(env, `Concurrent ${++n}`);
const stats = { games: 0, stars: 0, totalTime: 0, wins: 0 };
const blob = (level, extra = {}) => ({ v: 1, unlocked: level, levels: { [level]: { stars: 3, seconds: 20 } }, stats, ...extra });
const req = (d, progress, seq) => new Request(`${BASE}/progress`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}` },
  body: JSON.stringify({ progress, seq, delta: true }),
});
const storedLevels = async (d) => Object.keys(JSON.parse((await env.DB.prepare('select progress from players where id = ?').bind(d.playerId).first()).progress).levels).map(Number).sort((a, b) => a - b);

// A database whose conditional progress write is preceded by somebody else's write, `times` times.
function contended(times, d) {
  let left = times;
  return {
    ...env,
    DB: {
      prepare(sql) {
        const stmt = env.DB.prepare(sql);
        if (!sql.startsWith('update players set progress')) return stmt;
        return {
          bind: (...args) => ({
            run: async () => {
              if (left > 0) {
                left -= 1;
                const row = await env.DB.prepare('select progress, progress_updated_at from players where id = ?').bind(d.playerId).first();
                const other = JSON.parse(row.progress || '{"v":1,"levels":{}}');
                other.levels[100 + left] = { stars: 3, seconds: 5 };
                await env.DB.prepare('update players set progress = ?, progress_updated_at = ? where id = ?')
                  .bind(JSON.stringify(other), (row.progress_updated_at || 0) + 7, d.playerId).run();
              }
              return stmt.bind(...args).run();
            },
          }),
        };
      },
    },
  };
}

describe('PUT /progress compare-and-set', () => {
  it('parallel PUTs, each adding a different level, all survive', async () => {
    const d = await mk();
    await putProgressRoute(req(d, blob(1), 1), env);
    const calls = Array.from({ length: 8 }, (_, i) => putProgressRoute(req(d, blob(i + 2), i + 2), env));
    const statuses = (await Promise.all(calls)).map((r) => r.status);
    const stored = await storedLevels(d);
    // every request that answered 200 is in the stored copy; a 409 (still contended after the retries) is allowed
    // but must not have been written
    statuses.forEach((status, i) => { if (status === 200) expect(stored).toContain(i + 2); else expect(status).toBe(409); });
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThan(0);
  });
  it('when the row changes between the read and the write, the request is merged into the new copy (nothing lost)', async () => {
    const d = await mk();
    await putProgressRoute(req(d, blob(1), 1), env);
    const res = await putProgressRoute(req(d, blob(2), 2), contended(2, d));
    expect(res.status).toBe(200);
    expect(await storedLevels(d)).toEqual([1, 2, 100, 101]);
    const body = await res.json();
    expect(Object.keys(body.progress.levels).map(Number)).toContain(100);
  });
  it('still contended after the retries: 409 conflict, and that request was not written', async () => {
    const d = await mk();
    await putProgressRoute(req(d, blob(1), 1), env);
    const res = await putProgressRoute(req(d, blob(2), 2), contended(50, d));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('conflict');
    expect(await storedLevels(d)).not.toContain(2);
  });
  it('a retry of the same request after a 409 is counted once (the seq rule still holds)', async () => {
    const d = await mk();
    const gain = { v: 1, unlocked: 1, levels: {}, stats: { games: 2, stars: 3, totalTime: 40, wins: 1 } };
    await putProgressRoute(req(d, gain, 1), contended(50, d)); // 409
    const ok = await putProgressRoute(req(d, gain, 1), env);
    expect(ok.status).toBe(200);
    const again = await putProgressRoute(req(d, gain, 1), env);
    expect((await again.json()).progress.stats.games).toBe(2);
  });
  it('the first write of a brand new player (no stored copy) works through the route', async () => {
    const d = await mk();
    const res = await SELF.fetch(`${BASE}/progress`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}`, 'cf-connecting-ip': '10.86.0.1' },
      body: JSON.stringify({ progress: blob(3) }),
    });
    expect(res.status).toBe(200);
  });
});
