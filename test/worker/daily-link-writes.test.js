// S2-b: re-aligning the stored start writes only for a caller inside the device limit, only when the start differs, and
// never more than the limiter allows however many requests come.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers } from '../../src/worker/link.js';
import { dailyFor, dailySolution, dailyStartRoute } from '../../src/worker/daily.js';
import { dailySubmitAfterLink } from '../../src/worker/daily-link.js';

const BASE = 'https://example.com/api/v1';
const date = '2026-12-24';
const t0 = Date.parse('2026-12-24T12:00:00Z');
let n = 0;
const mk = () => createDevice(env, `Daily Writes ${++n}`);
const headers = (d) => ({ 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}` });

function counting(cap) {
  const used = new Map();
  return { limit: async ({ key }) => { used.set(key, (used.get(key) || 0) + 1); return { success: used.get(key) <= cap }; } };
}
// env whose D1 counts the writes to daily_starts
function spied(limiter) {
  const writes = { n: 0 };
  const DB = { prepare: (sql) => { if (/^\s*update daily_starts/i.test(sql)) writes.n += 1; return env.DB.prepare(sql); }, batch: (s) => env.DB.batch(s) };
  return { writes, e: { ...env, DB, RL_DEVICE: limiter } };
}
async function linkedPair() {
  const a = await mk(); const b = await mk();
  const start = async (d, now) => (await (await dailyStartRoute(new Request(`${BASE}/daily/start`, { method: 'POST', headers: headers(d), body: JSON.stringify({ date }) }), env, now)).json());
  const ta = (await start(a, t0 + 60_000)).startToken;
  const tb = (await start(b, t0)).startToken;
  await mergePlayers(env, a.playerId, b.playerId, t0 + 61_000);
  return { a, b, ta, tb };
}
async function wrongSubmit(e, device, token) {
  await dailyFor(env, date);
  const solution = await dailySolution(env, date);
  const wrong = solution.map((c) => (c + 1) % solution.length);
  return dailySubmitAfterLink(new Request(`${BASE}/daily/submit`, { method: 'POST', headers: headers(device), body: JSON.stringify({ date, startToken: token, dragons: wrong }) }), e, t0 + 120_000);
}

describe('S2-b daily start re-alignment', () => {
  it('a caller over the device limit causes no write at all', async () => {
    const { b, tb } = await linkedPair();
    const { writes, e } = spied({ limit: async () => ({ success: false }) });
    for (let i = 0; i < 5; i += 1) await wrongSubmit(e, b, tb);
    expect(writes.n).toBe(0);
  });
  it('alternating two genuine tokens 80 times writes no more than the limiter allows (30 a device)', async () => {
    const { a, b, ta, tb } = await linkedPair();
    const { writes, e } = spied(counting(30));
    for (let i = 0; i < 40; i += 1) { await wrongSubmit(e, a, ta); await wrongSubmit(e, b, tb); }
    expect(writes.n).toBeLessThanOrEqual(60); // 80 requests, 30 allowed per device
    expect(writes.n).toBeGreaterThan(0);
  });
  it('a start that already equals the token is never written, however often it is sent', async () => {
    const { b, tb } = await linkedPair();
    const { writes, e } = spied(counting(1000));
    for (let i = 0; i < 6; i += 1) await wrongSubmit(e, b, tb);
    expect(writes.n).toBe(1); // moved once, then equal
  });
  it('a forged token or one for another device costs no daily_starts query from the wrapper', async () => {
    const { b } = await linkedPair();
    const queries = [];
    const e = { ...env, DB: { prepare: (sql) => { queries.push(sql); return env.DB.prepare(sql); }, batch: (s) => env.DB.batch(s) } };
    await wrongSubmit(e, b, 'v1.x.y.1.zz');
    expect(queries.filter((q) => /daily_starts/.test(q))).toEqual([]);
  });
});
