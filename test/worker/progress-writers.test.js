// S2-c: every writer of a player's progress (PUT, reset, link merge) writes only over the copy it read, and the merge always
// moves progress_updated_at forward.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers } from '../../src/worker/link.js';
import { deleteProgressRoute, putProgressRoute } from '../../src/worker/progress.js';
import { readCopy, writeCopy } from '../../src/worker/progress-cas.js';

const BASE = 'https://example.com/api/v1';
let n = 0;
const mk = () => createDevice(env, `Writers ${++n}`);
const stats = { games: 0, stars: 0, totalTime: 0, wins: 0 };
const blob = (level) => ({ v: 1, unlocked: level, levels: { [level]: { stars: 3, seconds: 20 } }, stats });
const req = (d, method, body) => new Request(`${BASE}/progress`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}` }, body: body && JSON.stringify(body),
});
const put = (d, level, seq, e = env) => putProgressRoute(req(d, 'PUT', { progress: blob(level), seq, delta: true }), e);
const stored = async (d) => JSON.parse((await env.DB.prepare('select progress from players where id = ?').bind(d.playerId).first()).progress);
const column = (d) => env.DB.prepare('select progress_updated_at as t from players where id = ?').bind(d.playerId).first().then((r) => r.t);

// A D1 that lets somebody else save to `d`'s progress just before the first batch (or conditional update) goes through.
function interfering(d, { on, times = 1, level = 200 }) {
  let left = times;
  const other = async () => {
    const row = await env.DB.prepare('select progress, progress_updated_at from players where id = ?').bind(d.playerId).first();
    const copy = JSON.parse(row.progress || '{"v":1,"levels":{}}');
    copy.levels[level + left] = { stars: 3, seconds: 5 };
    await env.DB.prepare('update players set progress = ?, progress_updated_at = ? where id = ?')
      .bind(JSON.stringify(copy), (row.progress_updated_at || 0) + 3, d.playerId).run();
  };
  return {
    ...env,
    DB: {
      prepare(sql) {
        const stmt = env.DB.prepare(sql);
        if (on !== 'update' || !sql.startsWith('update players set progress')) return stmt;
        return { bind: (...args) => ({ run: async () => { if (left > 0) { left -= 1; await other(); } return stmt.bind(...args).run(); } }) };
      },
      async batch(statements) {
        if (on === 'batch' && left > 0) { left -= 1; await other(); }
        return env.DB.batch(statements);
      },
    },
  };
}

describe('S2-c link merge', () => {
  it('a save of the target that lands while the merge is being prepared is not lost', async () => {
    const a = await mk(); const b = await mk();
    await put(a, 1, 1); await put(b, 2, 1);
    await mergePlayers(interfering(a, { on: 'batch' }), a.playerId, b.playerId);
    const levels = Object.keys((await stored(a)).levels).map(Number);
    expect(levels).toEqual(expect.arrayContaining([1, 2, 200]));
  });
  it('a save of the joining player that lands in the same window is not lost either', async () => {
    const a = await mk(); const b = await mk();
    await put(a, 1, 1); await put(b, 2, 1);
    await mergePlayers(interfering(b, { on: 'batch', level: 300 }), a.playerId, b.playerId);
    expect(Object.keys((await stored(a)).levels).map(Number)).toEqual(expect.arrayContaining([1, 2, 300]));
  });
  it('still contended after three tries: the merge fails and changes nothing', async () => {
    const a = await mk(); const b = await mk();
    await put(a, 1, 1); await put(b, 2, 1);
    await expect(mergePlayers(interfering(a, { on: 'batch', times: 10 }), a.playerId, b.playerId)).rejects.toThrow();
    expect(await env.DB.prepare('select count(*) as c from players where id = ?').bind(b.playerId).first()).toEqual({ c: 1 });
  });
  it('the merged copy is stamped strictly later than both, even when the target synced last', async () => {
    const a = await mk(); const b = await mk();
    await put(b, 2, 1);
    await put(a, 1, 1);
    const before = Math.max(await column(a), await column(b));
    await mergePlayers(env, a.playerId, b.playerId, 1000); // a clock behind both
    expect(await column(a)).toBeGreaterThan(before);
  });
  it('a save that read the copy before the merge cannot write over the merged copy', async () => {
    const a = await mk(); const b = await mk();
    await put(a, 1, 1); await put(b, 2, 1);
    const old = await readCopy(env, a.playerId);
    await mergePlayers(env, a.playerId, b.playerId);
    expect(await writeCopy(env, a.playerId, old, '{"v":1}', old.progress_updated_at + 1)).toBe(false);
    expect(Object.keys((await stored(a)).levels).map(Number)).toEqual(expect.arrayContaining([1, 2]));
  });
  it('the devices\' sync counters survive the merge (a repeated seq is still counted once)', async () => {
    const a = await mk(); const b = await mk();
    const gain = { v: 1, unlocked: 1, levels: {}, stats: { games: 2, stars: 3, totalTime: 40, wins: 1 } };
    await putProgressRoute(req(a, 'PUT', { progress: gain, seq: 1, delta: true }), env);
    await putProgressRoute(req(b, 'PUT', { progress: gain, seq: 1, delta: true }), env);
    await mergePlayers(env, a.playerId, b.playerId);
    const after = await putProgressRoute(req(b, 'PUT', { progress: gain, seq: 1, delta: true }), env);
    expect((await after.json()).progress.stats.games).toBe(4);
    expect(Object.keys((await stored(a))._sync)).toEqual(expect.arrayContaining([a.deviceId, b.deviceId]));
  });
});

describe('S2-c reset', () => {
  it('a save that lands between the reset\'s read and write makes the reset read again, and the reset wins', async () => {
    const d = await mk();
    await put(d, 1, 1);
    const res = await deleteProgressRoute(req(d, 'DELETE'), interfering(d, { on: 'update' }));
    expect(res.status).toBe(200);
    expect(Object.keys((await stored(d)).levels)).toEqual([]);
    expect((await stored(d)).r).toBeGreaterThan(0);
  });
  it('still contended: 409 conflict and nothing written by the reset', async () => {
    const d = await mk();
    await put(d, 1, 1);
    const res = await deleteProgressRoute(req(d, 'DELETE'), interfering(d, { on: 'update', times: 20 }));
    expect(res.status).toBe(409);
    expect(Object.keys((await stored(d)).levels).length).toBeGreaterThan(0);
  });
});

describe('S3-13 non-ASCII text in a stored copy', () => {
  it('a save over a row that holds emoji still goes through (the copy is named by SQLite\'s own length)', async () => {
    const d = await mk();
    await env.DB.prepare('update players set progress = ?, progress_updated_at = 5 where id = ?')
      .bind(JSON.stringify({ v: 1, levels: {}, note: '\u{1F409} dragons \u{1F468}\u200D\u{1F469} \uFEFF' }), d.playerId).run();
    expect((await put(d, 1, 1)).status).toBe(200);
    expect((await put(d, 2, 2)).status).toBe(200);
  });
});
