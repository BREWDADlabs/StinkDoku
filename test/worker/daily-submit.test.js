import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { dailySubmitRoute } from '../../src/worker/daily.js';
import { createDevice } from '../../src/worker/auth.js';
import { signToken } from '../../src/worker/token.js';
import { liveStreak, streakAfter } from '../../src/worker/streak.js';
import { generate, hashString } from '../../src/shared/puzzle.js';
import { honestLog } from './honestLog.js';

const BASE = 'https://example.com/api/v1';

function makeDevice() {
  return createDevice(env, 'Puffy Snortwing 42');
}

function submitRequest(created, payload) {
  return new Request(`${BASE}/daily/submit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Device ${created.deviceId}.${created.deviceKey}`,
    },
    body: JSON.stringify(Array.isArray(payload.dragons) && payload.log === undefined ? { ...payload, log: honestLog(payload.dragons, payload.hints, payload.mistakes) } : payload),
  });
}

async function seedStart(created, date, startedAt) {
  await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)')
    .bind(created.playerId, date, startedAt)
    .run();
  return signToken(env.TOKEN_SECRET, created.deviceId, date, startedAt);
}

const solutionFor = (date) => generate(6, hashString(date)).solution;

describe('POST /api/v1/daily/submit', () => {
  it('rejects a wrong solution with 400 wrong_solution', async () => {
    const created = await makeDevice();
    const date = '2026-06-15';
    const startAt = Date.parse('2026-06-15T12:00:00Z');
    const token = await seedStart(created, date, startAt);
    const wrong = solutionFor(date).slice();
    wrong[0] = (wrong[0] + 1) % 6;
    const res = await dailySubmitRoute(
      submitRequest(created, { date, startToken: token, dragons: wrong, hints: 0, mistakes: 0 }),
      env, startAt + 60_000
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('wrong_solution');
  });

  it('rejects a too-fast run with 422 too_fast (and writes no row)', async () => {
    const created = await makeDevice();
    const date = '2026-06-16';
    const startAt = Date.parse('2026-06-16T12:00:00Z');
    const token = await seedStart(created, date, startAt);
    const res = await dailySubmitRoute(
      submitRequest(created, { date, startToken: token, dragons: solutionFor(date) }),
      env, startAt + 3_000
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('too_fast');
    const row = await env.DB.prepare('select count(*) as c from daily_results where player_id = ?').bind(created.playerId).first();
    expect(row.c).toBe(0);
  });

  it('accepts a fast-but-plausible run with flagged=true', async () => {
    const created = await makeDevice();
    const date = '2026-06-17';
    const startAt = Date.parse('2026-06-17T12:00:00Z');
    const token = await seedStart(created, date, startAt);
    const res = await dailySubmitRoute(
      submitRequest(created, { date, startToken: token, dragons: solutionFor(date), hints: 0, mistakes: 0 }),
      env, startAt + 10_000
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    // Flagged results are accepted but kept OFF the board, so the ranked total (non-flagged)
    // excludes this row.
    expect(body).toMatchObject({ accepted: true, elapsedMs: 10_000, flagged: true, streak: 1, total: 0 });
    const row = await env.DB.prepare('select flagged from daily_results where player_id = ? and date = ?').bind(created.playerId, date).first();
    expect(row.flagged).toBe(1);
  });

  it('returns the existing result on a duplicate submit (409)', async () => {
    const created = await makeDevice();
    const date = '2026-06-18';
    const startAt = Date.parse('2026-06-18T12:00:00Z');
    const token = await seedStart(created, date, startAt);
    const dragons = solutionFor(date);
    const first = await dailySubmitRoute(submitRequest(created, { date, startToken: token, dragons }), env, startAt + 60_000);
    expect(first.status).toBe(200);
    const second = await dailySubmitRoute(submitRequest(created, { date, startToken: token, dragons }), env, startAt + 90_000);
    expect(second.status).toBe(409);
    expect((await second.json()).elapsedMs).toBe(60_000);
  });

  it('rejects a token whose date does not match with 400 bad_token', async () => {
    const created = await makeDevice();
    const date = '2026-06-19';
    const startAt = Date.parse('2026-06-19T12:00:00Z');
    const token = await seedStart(created, date, startAt);
    const res = await dailySubmitRoute(
      submitRequest(created, { date: '2026-06-20', startToken: token, dragons: solutionFor(date) }),
      env, startAt + 60_000
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_token');
  });

  it("rejects another device's token with 400 bad_token", async () => {
    const a = await makeDevice();
    const b = await makeDevice();
    const date = '2026-06-21';
    const startAt = Date.parse('2026-06-21T12:00:00Z');
    const tokenA = await seedStart(a, date, startAt);
    const res = await dailySubmitRoute(
      submitRequest(b, { date, startToken: tokenA, dragons: solutionFor(date) }),
      env, startAt + 60_000
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_token');
  });

  it('rejects a submission more than 24 h after the start', async () => {
    const created = await makeDevice();
    const date = '2026-06-22';
    const startAt = Date.parse('2026-06-22T12:00:00Z');
    const token = await seedStart(created, date, startAt);
    const res = await dailySubmitRoute(
      submitRequest(created, { date, startToken: token, dragons: solutionFor(date) }),
      env, startAt + 25 * 60 * 60 * 1000
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_token');
  });

  it('increments the streak across consecutive days and resets after a gap', async () => {
    const created = await makeDevice();
    async function play(date) {
      const startAt = Date.parse(`${date}T12:00:00Z`);
      const token = await seedStart(created, date, startAt);
      const res = await dailySubmitRoute(
        submitRequest(created, { date, startToken: token, dragons: solutionFor(date) }),
        env, startAt + 60_000
      );
      return (await res.json()).streak;
    }
    expect(await play('2026-06-10')).toBe(1);
    expect(await play('2026-06-11')).toBe(2);
    expect(await play('2026-06-12')).toBe(3);
    expect(await play('2026-06-14')).toBe(1); // skipped the 13th
  });

  it('ranks by elapsed time', async () => {
    const fast = await makeDevice();
    const slow = await makeDevice();
    const date = '2026-06-23';
    const base = Date.parse('2026-06-23T12:00:00Z');
    const dragons = solutionFor(date);

    const fastToken = await seedStart(fast, date, base);
    await dailySubmitRoute(submitRequest(fast, { date, startToken: fastToken, dragons }), env, base + 40_000);

    const slowToken = await seedStart(slow, date, base);
    const slowRes = await dailySubmitRoute(submitRequest(slow, { date, startToken: slowToken, dragons }), env, base + 80_000);

    const body = await slowRes.json();
    expect(body.rank).toBe(2);
    expect(body.total).toBe(2);
  });

  it('ranks from the server clock and does not store a client-reported timer', async () => {
    const created = await makeDevice();
    const date = '2026-06-25';
    const startAt = Date.parse('2026-06-25T12:00:00Z');
    const token = await seedStart(created, date, startAt);
    const res = await dailySubmitRoute(
      submitRequest(created, {
        date, startToken: token, dragons: solutionFor(date), hints: 1, mistakes: 0, clientMs: 1,
      }),
      env, startAt + 60_000
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.elapsedMs).toBe(60_000);
    expect(body.flagged).toBe(false);
    const row = await env.DB.prepare(
      'select elapsed_ms, client_ms, flagged from daily_results where player_id = ? and date = ?'
    ).bind(created.playerId, date).first();
    expect(row).toEqual({ elapsed_ms: 60_000, client_ms: null, flagged: 0 });
  });

  it('ranks by ranked time (hints and mistakes add seconds) and reports the penalty', async () => {
    const hinty = await makeDevice();
    const clean = await makeDevice();
    const date = '2026-06-24';
    const base = Date.parse('2026-06-24T12:00:00Z');
    const dragons = solutionFor(date);

    const cleanToken = await seedStart(clean, date, base);
    await dailySubmitRoute(submitRequest(clean, { date, startToken: cleanToken, dragons }), env, base + 60_000);

    const hintyToken = await seedStart(hinty, date, base);
    const res = await dailySubmitRoute(submitRequest(hinty, { date, startToken: hintyToken, dragons, hints: 2, mistakes: 1 }), env, base + 50_000);
    const body = await res.json();
    // 50 s on the clock + 2 hints (20 s) + 1 mistake (5 s) = 75 s > the clean 60 s run.
    expect(body).toMatchObject({ elapsedMs: 50_000, penaltyMs: 25_000, adjustedMs: 75_000, rank: 2, total: 2 });
  });
});

describe('the race streak across midnight and after a missed day', () => {
  async function race(created, date, startAt, finishAt) {
    const token = await seedStart(created, date, startAt);
    const res = await dailySubmitRoute(submitRequest(created, { date, startToken: token, dragons: solutionFor(date) }), env, finishAt);
    return res.json();
  }
  const lastDaily = async (created) => (await env.DB.prepare('select streak, last_daily from players where id = ?').bind(created.playerId).first());

  it('a race started just before midnight UTC and finished just after carries the streak on', async () => {
    const created = await makeDevice();
    expect((await race(created, '2026-07-01', Date.parse('2026-07-01T12:00:00Z'), Date.parse('2026-07-01T12:01:00Z'))).streak).toBe(1);
    // Day 2: started 23:59:30, finished 00:00:40 on day 3. It is day 2's race, and day 1 was the day before it.
    const late = await race(created, '2026-07-02', Date.parse('2026-07-02T23:59:30Z'), Date.parse('2026-07-03T00:00:40Z'));
    expect(late).toMatchObject({ accepted: true, streak: 2 });
    expect(await lastDaily(created)).toEqual({ streak: 2, last_daily: '2026-07-02' });
    // Day 3's own race, later that day, makes three.
    expect((await race(created, '2026-07-03', Date.parse('2026-07-03T09:00:00Z'), Date.parse('2026-07-03T09:01:00Z'))).streak).toBe(3);
  });

  it('a race for an earlier day that arrives after a later day was counted does not pull the streak back', async () => {
    const created = await makeDevice();
    await race(created, '2026-07-10', Date.parse('2026-07-10T12:00:00Z'), Date.parse('2026-07-10T12:01:00Z'));
    // Day 11's race is started in the last seconds of the day and left open; day 12's race is finished first.
    const tokenLate = await seedStart(created, '2026-07-11', Date.parse('2026-07-11T23:59:50Z'));
    expect((await race(created, '2026-07-12', Date.parse('2026-07-12T00:00:05Z'), Date.parse('2026-07-12T00:01:05Z'))).streak).toBe(1);
    const res = await dailySubmitRoute(submitRequest(created, { date: '2026-07-11', startToken: tokenLate, dragons: solutionFor('2026-07-11') }), env, Date.parse('2026-07-12T00:02:00Z'));
    expect(res.status).toBe(200);
    expect(await lastDaily(created)).toEqual({ streak: 1, last_daily: '2026-07-12' });
  });

  it('finishing the same day twice counts once', async () => {
    const created = await makeDevice();
    const first = await race(created, '2026-07-20', Date.parse('2026-07-20T12:00:00Z'), Date.parse('2026-07-20T12:01:00Z'));
    const token = await signToken(env.TOKEN_SECRET, created.deviceId, '2026-07-20', Date.parse('2026-07-20T12:00:00Z'));
    const again = await dailySubmitRoute(submitRequest(created, { date: '2026-07-20', startToken: token, dragons: solutionFor('2026-07-20') }), env, Date.parse('2026-07-20T12:05:00Z'));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ accepted: true, elapsedMs: first.elapsedMs, streak: 1 });
    expect(await lastDaily(created)).toEqual({ streak: 1, last_daily: '2026-07-20' });
  });
});

describe('streak rules', () => {
  it('streakAfter: one more after the day before, 1 after a gap, unchanged for a day already counted', () => {
    expect(streakAfter(0, null, '2026-07-01')).toEqual({ streak: 1, lastDaily: '2026-07-01' });
    expect(streakAfter(4, '2026-06-30', '2026-07-01')).toEqual({ streak: 5, lastDaily: '2026-07-01' });
    expect(streakAfter(4, '2026-06-29', '2026-07-01')).toEqual({ streak: 1, lastDaily: '2026-07-01' });
    expect(streakAfter(4, '2026-07-01', '2026-07-01')).toEqual({ streak: 4, lastDaily: '2026-07-01' });
    expect(streakAfter(4, '2026-07-02', '2026-07-01')).toEqual({ streak: 4, lastDaily: '2026-07-02' });
    expect(streakAfter(7, '2026-12-31', '2027-01-01')).toEqual({ streak: 8, lastDaily: '2027-01-01' }); // across a year
    expect(streakAfter(7, '2028-02-28', '2028-02-29')).toEqual({ streak: 8, lastDaily: '2028-02-29' }); // a leap day
    expect(streakAfter(7, '2028-02-28', '2028-03-01')).toEqual({ streak: 1, lastDaily: '2028-03-01' });
  });

  it('liveStreak: the stored number today and the day after the last race, 0 once a day is missed', () => {
    expect(liveStreak(5, '2026-07-01', '2026-07-01')).toBe(5);
    expect(liveStreak(5, '2026-07-01', '2026-07-02')).toBe(5);
    expect(liveStreak(5, '2026-07-01', '2026-07-03')).toBe(0);
    expect(liveStreak(5, null, '2026-07-03')).toBe(0);
    expect(liveStreak(null, '2026-07-03', '2026-07-03')).toBe(0);
  });
});
