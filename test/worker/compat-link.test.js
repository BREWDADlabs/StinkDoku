// The link flow of the released apps (v1.0.1-53 and v1.0.3-56; platform/link.ts and apiRoutes.ts are identical in both):
// POST /link/code with no body -> { code, expiresAt }; POST /link/join { code } -> { linked, nickname, deviceCount };
// GET /link/devices; and the sync that follows, whose body the tag's own syncPayload builds with the device's reset mark `r`.
// The branch's link merge remembers the reset marks of both players (`_linked`); an old app must still get the shapes it reads.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { syncPayload } from './compat-fixtures/tag-sync-builder.mjs';

const BASE = 'https://example.com/api/v1';
const SETTINGS = { sound: true, haptics: true, autoShade: true, patterns: true, theme: 'system', settingsUpdatedAt: 0 };
let ip = 0;
async function register() {
  ip += 1;
  const res = await SELF.fetch(`${BASE}/device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.61.0.${ip}` }, body: JSON.stringify({ platform: 'ios' }) });
  return res.json();
}
async function call(device, method, path, body) {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), Authorization: `Device ${device.deviceId}.${device.deviceKey}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const saveOf = (reset, done, stats) => {
  const levels = {};
  for (let n = 1; n <= done; n += 1) levels[n] = { done: true, stars: 2, seconds: 30 + n };
  return { campaignVersion: 3, progressReset: reset, unlocked: done + 1, levels, stats };
};
const stats = (n) => ({ games: n, stars: 2 * n, bestStreak: n, totalTime: 30 * n, wins: n });
// What progressSync.ts sends: the delta since the last reply, `seq` and `delta: true`.
const sync = (device, save, seq = 0) => call(device, 'PUT', '/progress', { progress: syncPayload(save, SETTINGS, { stats: {} }, Date.now(), null), seq, delta: true });
const PROGRESS_KEYS = new Set(['v', 'c', 'r', 'unlocked', 'levels', 'stats', 'settings', 'settingsUpdatedAt', 'updatedAt', 'extras']);

describe('linking with an old app', () => {
  it('answers the shapes the old app reads, and the join of a second device that each reset once keeps both sides', async () => {
    const a = await register();
    const b = await register();
    // Each player resets once (DELETE /progress mints the mark `r`), then plays on. B is further on.
    await sync(a, saveOf(0, 3, stats(3)));
    const resetA = (await call(a, 'DELETE', '/progress')).body;
    expect(resetA).toMatchObject({ reset: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await sync(b, saveOf(0, 5, stats(5)));
    const resetB = (await call(b, 'DELETE', '/progress')).body;
    expect(resetB.r).toBeGreaterThan(resetA.r);
    expect((await sync(a, saveOf(resetA.r, 2, stats(2)), 1)).status).toBe(200);
    expect((await sync(b, saveOf(resetB.r, 12, stats(12)), 1)).status).toBe(200);

    const made = await call(a, 'POST', '/link/code');
    expect(made.status).toBe(200);
    expect(made.body.code).toMatch(/^[A-Z0-9]{8}$/);
    expect(typeof made.body.expiresAt).toBe('number');
    const joined = await call(b, 'POST', '/link/join', { code: made.body.code });
    expect(joined).toMatchObject({ status: 200, body: { linked: true, deviceCount: 2 } });
    expect(Object.keys(joined.body).sort()).toEqual(['deviceCount', 'linked', 'nickname']);
    expect((await call(a, 'GET', '/link/devices')).body.count).toBe(2);

    // A still holds the older mark, B the newer; both sync again and neither side's levels disappear.
    const fromA = await sync(a, saveOf(resetA.r, 3, stats(3)), 2);
    expect(fromA.status).toBe(200);
    const fromB = await sync(b, saveOf(resetB.r, 13, stats(13)), 2);
    expect(fromB.status).toBe(200);
    const got = await call(a, 'GET', '/progress');
    expect(Object.keys(got.body.progress.levels)).toHaveLength(13);
    expect(got.body.progress.levels['3']).toEqual({ stars: 2, seconds: 33 });
    // The remembered marks and the repeat bookkeeping are for the server only: the old app never sees them.
    for (const reply of [fromA.body.progress, fromB.body.progress, got.body.progress]) {
      expect(Object.keys(reply).filter((key) => !PROGRESS_KEYS.has(key))).toEqual([]);
    }
  });

  it('refuses a code the old app mistypes, a used code and its own code with the codes it already handles', async () => {
    const a = await register();
    const b = await register();
    const made = await call(a, 'POST', '/link/code');
    expect((await call(a, 'POST', '/link/join', { code: made.body.code })).body.error).toBe('self_code');
    expect((await call(b, 'POST', '/link/join', { code: 'nope' })).body.error).toBe('bad_code');
    expect((await call(b, 'POST', '/link/join', { code: made.body.code.toLowerCase() })).status).toBe(200);
    expect((await call(b, 'POST', '/link/join', { code: made.body.code })).status).toBeGreaterThanOrEqual(404);
  });

  it('keeps the stored link bookkeeping out of a "delete my data" and a reset', async () => {
    const a = await register();
    const b = await register();
    await call(b, 'DELETE', '/progress');
    await call(a, 'DELETE', '/progress');
    const made = await call(a, 'POST', '/link/code');
    await call(b, 'POST', '/link/join', { code: made.body.code });
    const reset = await call(a, 'DELETE', '/progress');
    expect(reset.status).toBe(200);
    const row = await env.DB.prepare('select p.progress as progress from players p join devices d on d.player_id = p.id where d.id = ?').bind(a.deviceId).first();
    expect(JSON.parse(row.progress)._linked).toBeUndefined();
  });
});
