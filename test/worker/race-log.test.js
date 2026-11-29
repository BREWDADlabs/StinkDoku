import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { RACE_LOG_CHECK, dailySubmitRoute, replayRaceLog } from '../../src/worker/daily.js';
import { createDevice } from '../../src/worker/auth.js';
import { signToken } from '../../src/worker/token.js';
import { generate, hashString } from '../../src/shared/puzzle.js';

const BASE = 'https://example.com/api/v1';
const SOLUTION = [2, 0, 3, 1];
const honest = [[1000, 2, 'd'], [2000, 4, 'd'], [3000, 11, 'd'], [4000, 13, 'd']]; // rows 0..3; (1,0)=4, (2,3)=11, (3,1)=13

describe('replayRaceLog', () => {
  it('counts wrong dragons and hints from an honest log', () => {
    const log = [[500, 0, 'd'], [800, 5, 'h'], [1500, 2, 'd'], [2000, 4, 'd'], [2500, 9, 'd'], [3000, 11, 'd'], [4000, 13, 'd']];
    expect(replayRaceLog(log, SOLUTION, 4, 5000)).toEqual({ ok: true, mistakes: 2, hints: 1 });
  });
  it('a clean log has no mistakes and no hints, and a repeated correct dragon counts once', () => {
    expect(replayRaceLog(honest, SOLUTION, 4, 5000)).toEqual({ ok: true, mistakes: 0, hints: 0 });
    expect(replayRaceLog([...honest, [4500, 13, 'd']], SOLUTION, 4, 5000)).toEqual({ ok: true, mistakes: 0, hints: 0 });
  });
  it('rejects logs that cannot be a real race', () => {
    const bad = (log) => replayRaceLog(log, SOLUTION, 4, 5000).reason;
    expect(bad([])).toBe('shape');
    expect(bad('x')).toBe('shape');
    expect(bad([[1, 2]])).toBe('shape');
    expect(bad([[-5, 2, 'd']])).toBe('shape');
    expect(bad([[1.5, 2, 'd']])).toBe('shape');
    expect(bad([[1, 99, 'd']])).toBe('shape');
    expect(bad([[1, -1, 'd']])).toBe('shape');
    expect(bad([[1, 2, 'x']])).toBe('shape');
    expect(bad(honest.slice(0, 3))).toBe('incomplete');
    expect(bad(Array(401).fill([1, 2, 'd']))).toBe('shape');
  });
});

describe('an honest race is never refused over its clock or its hints', () => {
  it('times that go backwards or run past the finish (a phone that corrected its clock mid-race) are accepted', () => {
    const back = [[3000, 2, 'd'], [1000, 4, 'd'], [2500, 11, 'd'], [2600, 13, 'd']];
    expect(replayRaceLog(back, SOLUTION, 4)).toEqual({ ok: true, mistakes: 0, hints: 0 });
    const ahead = honest.map(([t, c, k]) => [t + 60_000, c, k]);
    expect(replayRaceLog(ahead, SOLUTION, 4)).toEqual({ ok: true, mistakes: 0, hints: 0 });
  });
  it('every hint is counted, however many (a race restarted after its hints were used), and each adds its penalty', () => {
    const log = [...Array(5).fill([100, -1, 'h']), ...honest.map(([t, c, k]) => [t + 200, c, k])];
    expect(replayRaceLog(log, SOLUTION, 4)).toEqual({ ok: true, mistakes: 0, hints: 5 });
  });
});

describe('the check is on', () => {
  it('RACE_LOG_CHECK is true', () => expect(RACE_LOG_CHECK).toBe(true));
});

function request(created, payload) {
  return new Request(`${BASE}/daily/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Device ${created.deviceId}.${created.deviceKey}` },
    body: JSON.stringify(payload),
  });
}
async function setup(date) {
  const created = await createDevice(env, 'Puffy Snortwing 42');
  const startAt = Date.parse(`${date}T12:00:00Z`);
  await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)').bind(created.playerId, date, startAt).run();
  const token = await signToken(env.TOKEN_SECRET, created.deviceId, date, startAt);
  const solution = generate(6, hashString(date)).solution;
  const log = solution.flatMap((col, row) => [[2000 + row * 1000, row * 6 + col, 'd']]);
  return { created, startAt, token, solution, log };
}
const on = { ...env, RACE_LOG_CHECK: '1' };

describe('POST /daily/submit with a move log', () => {
  it('a result sent without a log (an older app) is accepted and counts for the streak, but is flagged off the board', async () => {
    const date = '2026-07-01';
    const { created, startAt, token, solution } = await setup(date);
    const res = await dailySubmitRoute(request(created, { date, startToken: token, dragons: solution, hints: 1, mistakes: 2 }), env, startAt + 60_000);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ penaltyMs: 1 * 10_000 + 2 * 5_000, flagged: true, streak: 1 });
    const row = await env.DB.prepare('select flagged from daily_results where player_id = ? and date = ?').bind(created.playerId, date).first();
    expect(row.flagged).toBe(1);
  });

  it('a result with an honest log at a human pace is not flagged', async () => {
    const date = '2026-07-05';
    const { created, startAt, token, solution, log } = await setup(date);
    const res = await dailySubmitRoute(request(created, { date, startToken: token, dragons: solution, hints: 0, mistakes: 0, log }), env, startAt + 60_000);
    expect((await res.json()).flagged).toBe(false);
  });
  it('check on, honest log: the server counts the mistakes and hints itself, whatever the client said', async () => {
    const date = '2026-07-02';
    const { created, startAt, token, solution, log } = await setup(date);
    const wrong = (solution[0] + 1) % 6;
    const honestLog = [[500, wrong, 'd'], [900, 7, 'h'], ...log];
    const res = await dailySubmitRoute(request(created, { date, startToken: token, dragons: solution, hints: 0, mistakes: 0, log: honestLog }), on, startAt + 60_000);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ penaltyMs: 1 * 10_000 + 1 * 5_000 });
    const row = await env.DB.prepare('select hints, mistakes from daily_results where player_id = ? and date = ?').bind(created.playerId, date).first();
    expect(row).toEqual({ hints: 1, mistakes: 1 });
  });
  it('check on, tampered log: refused with bad_log and nothing is saved', async () => {
    const date = '2026-07-03';
    const { created, startAt, token, solution, log } = await setup(date);
    const res = await dailySubmitRoute(request(created, { date, startToken: token, dragons: solution, hints: 0, mistakes: 0, log: log.slice(0, 3) }), on, startAt + 60_000);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_log');
    const row = await env.DB.prepare('select count(*) as c from daily_results where player_id = ?').bind(created.playerId).first();
    expect(row.c).toBe(0);
  });
  it('check on, no log (an older app): handled exactly as before', async () => {
    const date = '2026-07-04';
    const { created, startAt, token, solution } = await setup(date);
    const res = await dailySubmitRoute(request(created, { date, startToken: token, dragons: solution, hints: 2, mistakes: 1 }), on, startAt + 60_000);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ penaltyMs: 2 * 10_000 + 1 * 5_000 });
  });
});
