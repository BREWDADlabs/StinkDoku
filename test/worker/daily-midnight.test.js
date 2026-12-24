// A Daily Race started before midnight UTC and resumed after it. The race belongs to the day it started on: its start row, its
// board and its token are that day's, and the result is ranked on that day's board. The client asks `start` again to get a fresh
// token when it resumes (the same start time comes back), but `start` only took yesterday in the first ten minutes after
// midnight, and `today` only ever sent the new day's board, so a race left over midnight could not be picked up again.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { dailyFor, dailySolution, dailySubmitRoute } from '../../src/worker/daily.js';
import { createDevice } from '../../src/worker/auth.js';
import { honestLog } from './honestLog.js';

const BASE = 'https://example.com/api/v1';
const DAY = '2026-12-23';
const NEXT = '2026-12-24';
const at = (date, time) => Date.parse(`${date}T${time}Z`);

const headers = (device) => ({ 'Content-Type': 'application/json', Authorization: `Device ${device.deviceId}.${device.deviceKey}` });
function viaWorker(path, now, { device, body, method = body ? 'POST' : 'GET' } = {}) {
  const request = new Request(`${BASE}${path}`, { method, headers: device ? headers(device) : {}, body: body ? JSON.stringify(body) : undefined });
  return worker.fetch(request, { ...env, NOW_OVERRIDE: now }, { waitUntil() {}, passThroughOnException() {} });
}
const start = (device, date, now) => viaWorker('/daily/start', now, { device, body: { date } });

describe('a race resumed after midnight UTC', () => {
  it('gets a fresh token for the day it started on, with the same start time, up to a day after the start', async () => {
    const device = await createDevice(env, 'Midnight Racer');
    const first = await (await start(device, DAY, at(DAY, '23:50:00'))).json();
    expect(first.startedAt).toBe(at(DAY, '23:50:00'));
    const res = await start(device, DAY, at(NEXT, '00:30:00')); // far past the first ten minutes
    expect(res.status).toBe(200);
    const again = await res.json();
    expect(again).toMatchObject({ date: DAY, startedAt: first.startedAt });
    expect(typeof again.startToken).toBe('string');
    const late = await start(device, DAY, at(NEXT, '23:40:00')); // 23 h 50 min after the start
    expect(late.status).toBe(200);
  });

  it('can then be finished and is ranked on the day it started on', async () => {
    const device = await createDevice(env, 'Midnight Finisher');
    await start(device, DAY, at(DAY, '23:50:00'));
    const { startToken } = await (await start(device, DAY, at(NEXT, '00:30:00'))).json();
    const solution = await dailySolution(env, DAY);
    const body = { date: DAY, startToken, dragons: solution, hints: 0, mistakes: 0, log: honestLog(solution, 0, 0) };
    const res = await dailySubmitRoute(new Request(`${BASE}/daily/submit`, { method: 'POST', headers: headers(device), body: JSON.stringify(body) }), env, at(NEXT, '00:31:00'));
    expect(res.status).toBe(200);
    expect((await res.json()).elapsedMs).toBe(41 * 60_000);
    const row = await env.DB.prepare('select date from daily_results where player_id = ?').bind(device.playerId).first();
    expect(row.date).toBe(DAY);
  });

  it('is not given a token for a day it never started, or one that started more than a day ago', async () => {
    const device = await createDevice(env, 'Midnight Stranger');
    expect((await start(device, DAY, at(NEXT, '00:30:00'))).status).toBe(400); // no start row: no new race on an old day
    expect((await (await start(device, DAY, at(NEXT, '00:30:00'))).json()).error).toBe('wrong_date');
    await start(device, DAY, at(DAY, '00:05:00'));
    expect((await start(device, DAY, at(NEXT, '00:20:00'))).status).toBe(400); // 24 h 15 min after the start: the result would be refused
    const other = await createDevice(env, 'Midnight Other');
    await start(other, DAY, at(DAY, '23:50:00'));
    expect((await start(device, DAY, at(NEXT, '00:30:00'))).status).toBe(400); // another player's row does not count
  });

  it('leaves the rest of start as it was', async () => {
    const device = await createDevice(env, 'Midnight Plain');
    expect((await start(device, NEXT, at(NEXT, '00:30:00'))).status).toBe(200); // today
    expect((await start(device, DAY, at(NEXT, '00:05:00'))).status).toBe(200); // first ten minutes: the old rule still applies
    expect((await start(device, '2026-12-20', at(NEXT, '00:30:00'))).status).toBe(400);
    expect((await start(device, '2026-12-25', at(NEXT, '00:30:00'))).status).toBe(400); // tomorrow
    expect((await start(device, 'x', at(NEXT, '00:30:00'))).status).toBe(400);
    expect((await viaWorker('/daily/start', at(NEXT, '00:30:00'), { device, body: {} })).status).toBe(400);
    const banned = await createDevice(env, 'Midnight Banned');
    await start(banned, DAY, at(DAY, '23:50:00'));
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(banned.playerId).run();
    expect((await start(banned, DAY, at(NEXT, '00:30:00'))).status).toBe(403);
    expect((await viaWorker('/daily/start', at(NEXT, '00:30:00'), { body: { date: DAY } })).status).toBe(401);
  });
});

describe('the board of the day before', () => {
  it('can be asked for by date on the day after, so a resumed race gets its own board', async () => {
    const yesterday = await dailyFor(env, DAY);
    const res = await viaWorker(`/daily/today?date=${DAY}`, at(NEXT, '00:30:00'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ date: DAY, n: yesterday.n, regions: yesterday.regions, engine: yesterday.engine, serverNow: at(NEXT, '00:30:00') });
  });

  it('is the only other board: any other date, or none, is still today\'s', async () => {
    const plain = await (await viaWorker('/daily/today', at(NEXT, '00:30:00'))).json();
    for (const query of ['', '?date=2026-12-20', '?date=2027-01-01', '?date=garbage', `?date=${DAY}x`]) {
      const got = await (await viaWorker(`/daily/today${query}`, at(NEXT, '00:30:00'))).json();
      expect(got.date, query).toBe(plain.date);
      expect(got.date, query).not.toBe(DAY);
    }
  });
});
