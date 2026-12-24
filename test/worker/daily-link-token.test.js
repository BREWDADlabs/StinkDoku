// C3.8: a Daily Race started on a device that was linked in the meantime can still be submitted with the token it holds.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers } from '../../src/worker/link.js';
import { dailyFor, dailySolution, dailyStartRoute } from '../../src/worker/daily.js';
import { dailySubmitAfterLink } from '../../src/worker/daily-link.js';
import { signToken } from '../../src/worker/token.js';
import { honestLog } from './honestLog.js';

const BASE = 'https://example.com/api/v1';
const date = '2026-12-24';
const t0 = Date.parse('2026-12-24T12:00:00Z');
let n = 0;
const mk = () => createDevice(env, `Daily Link ${++n}`);
const headers = (d) => ({ 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}` });
const startFor = async (d, now) => (await dailyStartRoute(new Request(`${BASE}/daily/start`, { method: 'POST', headers: headers(d), body: JSON.stringify({ date }) }), env, now)).json();
async function submit(d, token, now, extra = {}) {
  await dailyFor(env, date);
  const dragons = await dailySolution(env, date);
  const res = await dailySubmitAfterLink(new Request(`${BASE}/daily/submit`, {
    method: 'POST', headers: headers(d), body: JSON.stringify({ date, startToken: token, dragons, log: honestLog(dragons, 0, 0), ...extra }),
  }), env, now);
  return { status: res.status, body: await res.json() };
}
const storedStart = (playerId) => env.DB.prepare('select started_at from daily_starts where player_id = ? and date = ?').bind(playerId, date).first();

describe('C3.8 start token across a link', () => {
  it('the joining device is timed from ITS OWN start, not from the surviving start row', async () => {
    const a = await mk(); const b = await mk();
    await startFor(a, t0);
    const sb = await startFor(b, t0 + 5000);
    await mergePlayers(env, a.playerId, b.playerId, t0 + 6000);
    const res = await submit(b, sb.startToken, t0 + 120_000);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ accepted: true, elapsedMs: 115_000 });
  });
  it('a token the device holds keeps its own start: start on B, start on A later, link, submit with B\'s token: timed from B\'s start (a fresh start after the link is a fresh start)', async () => {
    const a = await mk(); const b = await mk();
    const sb = await startFor(b, t0);
    await startFor(a, t0 + 60_000);
    await mergePlayers(env, a.playerId, b.playerId, t0 + 61_000); // A (later start) survives
    expect((await storedStart(a.playerId)).started_at).toBe(t0 + 60_000);
    const res = await submit(b, sb.startToken, t0 + 120_000);
    expect(res.body).toMatchObject({ accepted: true, elapsedMs: 120_000 }); // not 60_000
  });
  it('the merged player submits from either device and is timed from that device\'s real start', async () => {
    const a = await mk(); const b = await mk();
    const sa = await startFor(a, t0 + 60_000);
    await startFor(b, t0);
    await mergePlayers(env, a.playerId, b.playerId, t0 + 61_000);
    const res = await submit(a, sa.startToken, t0 + 150_000);
    expect(res.body).toMatchObject({ accepted: true, elapsedMs: 90_000 });
    const again = await submit(b, (await startFor(b, t0 + 160_000)).startToken, t0 + 170_000); // one result a day: the saved one
    expect(again.body.elapsedMs).toBe(90_000);
  });
  it('the stored start follows the device that submits', async () => {
    const a = await mk(); const b = await mk();
    const sa = await startFor(a, t0 + 60_000);
    const sb = await startFor(b, t0);
    await mergePlayers(env, a.playerId, b.playerId, t0 + 61_000);
    expect((await submit(b, sb.startToken, t0 + 100_000, { hints: 0 })).body.elapsedMs).toBe(100_000);
    expect((await storedStart(a.playerId)).started_at).toBe(t0);
    expect(sa.startToken).toBeTruthy();
  });
  it('the target device submits with its own token as before', async () => {
    const a = await mk(); const b = await mk();
    const sa = await startFor(a, t0);
    await startFor(b, t0 + 5000);
    await mergePlayers(env, a.playerId, b.playerId, t0 + 6000);
    const res = await submit(a, sa.startToken, t0 + 90_000);
    expect(res.body).toMatchObject({ accepted: true, elapsedMs: 90_000 });
  });
});

describe('C3.8 other tokens stay refused', () => {
  it('an unlinked player is unaffected: a normal token is accepted, a forged one is still bad_token', async () => {
    const a = await mk();
    const sa = await startFor(a, t0);
    expect((await submit(a, `${sa.startToken}x`, t0 + 60_000)).body.error).toBe('bad_token');
    expect((await submit(a, sa.startToken, t0 + 60_000)).status).toBe(200);
  });
  it('a token signed for another device, or another date, is still refused after a link', async () => {
    const a = await mk(); const b = await mk(); const c = await mk();
    await startFor(a, t0);
    await startFor(b, t0 + 5000);
    const sc = await startFor(c, t0);
    await mergePlayers(env, a.playerId, b.playerId, t0 + 6000);
    expect((await submit(b, sc.startToken, t0 + 60_000)).body.error).toBe('bad_token');
    const otherDate = await signToken(env.TOKEN_SECRET, b.deviceId, '2026-12-23', t0 + 5000);
    expect((await submit(b, otherDate, t0 + 60_000)).body.error).toBe('bad_token');
  });
  it('a made-up start time is refused (the token must be signed by the server)', async () => {
    const a = await mk(); const b = await mk();
    await startFor(a, t0);
    await mergePlayers(env, a.playerId, b.playerId, t0 + 6000);
    expect((await submit(b, 'v1.x.y.z.sig', t0 + 60_000)).body.error).toBe('bad_token');
  });
  it('a malformed body goes to the normal route and gets its normal answer', async () => {
    const a = await mk();
    const res = await dailySubmitAfterLink(new Request(`${BASE}/daily/submit`, { method: 'POST', headers: headers(a), body: 'not json' }), env, t0);
    expect(res.status).toBe(400);
  });
});
