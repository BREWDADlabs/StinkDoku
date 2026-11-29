// The arithmetic behind docs/RESOURCE_BUDGET.md, and a check that the document's tables are exactly what the
// measured unit costs and the model give (so a number in it cannot be edited by hand or go stale).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ASSUMPTIONS, LIMITS, METERS, TIERS, add, ceiling, existingDay, fitLine, fits, friendsLiveDay, metersOf, unitsOf, worst, zero } from './model.mjs';
import { DATA_FILE, DOC_FILE, blocks, fill } from './report.mjs';

const data = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
const units = unitsOf(data);

describe('the measured unit costs', () => {
  it('cover every action the model needs, measured with the cleanup wait', () => {
    const ids = data.rows.map((row) => row.id);
    for (const id of ['first_launch', 'returning_launch', 'level_win', 'daily_practice_win', 'race_0', 'board_global_0', 'board_friends_0', 'friends_open', 'friend_add', 'challenge', 'room_match', 'quick_pairing', 'quick_queue_alarm', 'room_cleanup_x3', 'delete_my_data']) expect(ids, id).toContain(id);
    expect(data.quick).toBe(false);
  });

  it('the room match really was two players with about 60 marks each, played to a win', () => {
    const match = data.rows.find((row) => row.id === 'room_match');
    expect(match.match.marks).toEqual({ a: 60, b: 60 });
    expect(match.match.reason).toBe('solved');
    expect(match.cost.doSocketMessages).toBeGreaterThanOrEqual(120);
    expect(match.cost.doFetch).toBe(2);
  });

  it('no statement escaped the row count', () => {
    for (const row of data.rows) expect(row.d1UnmeteredStatements, row.id).toBe(0);
  });
});

describe('the model', () => {
  it('fits a line through measured points', () => {
    const { a, b } = fitLine([[0, 5], [300, 1505], [1200, 6005]]);
    expect(a).toBeCloseTo(5, 6);
    expect(b).toBeCloseTo(5, 6);
    expect(fitLine([[1, 7]])).toEqual({ a: 7, b: 0 });
  });

  it('turns a cost into the seven meters, with awake time as GB-s at 128 MB', () => {
    const m = metersOf({ workerRequests: 3, doRequests: 14.4, doHandlerMs: 500, doTimerHoldMs: 9500, doRowsRead: 1, doRowsWritten: 2, d1RowsRead: 4, d1RowsWritten: 5 });
    expect(m.doDurationGbS).toBeCloseTo(1.28, 6);
    expect(Object.keys(m)).toEqual(METERS.map(([key]) => key));
    expect(Object.keys(LIMITS)).toEqual(METERS.map(([key]) => key));
  });

  it('the paper estimate of Friends Live counts 8 Worker requests, 4 + renewals / 20 object requests and 4 + renewals D1 writes a player-hour', () => {
    expect(friendsLiveDay(25, 180)).toMatchObject({ workerRequests: 1200, doRequests: 750, d1RowsWritten: 3600, doRowsWritten: 600 });
    expect(friendsLiveDay(500, 180)).toMatchObject({ workerRequests: 24_000, doRequests: 15_000, d1RowsWritten: 72_000, doRowsWritten: 12_000 });
    expect(friendsLiveDay(500, 600).d1RowsWritten).toBe(30_000); // 6 renewals and 4 connections an hour
  });

  it('player-hours are concurrent x 6, and requests grow in step with them', () => {
    const one = existingDay(100, units);
    const two = existingDay(200, units);
    expect(one.hours).toBe(600);
    expect(one.players).toBe(600 / ASSUMPTIONS.hoursPerPlayerPerDay.value);
    expect(two.total.workerRequests).toBeCloseTo(2 * one.total.workerRequests, 6);
    expect(two.total.doRowsWritten).toBeCloseTo(2 * one.total.doRowsWritten, 6);
  });

  it('D1 rows read grow faster than the players (each leaderboard query reads the whole day)', () => {
    const one = existingDay(100, units).total.d1RowsRead;
    const two = existingDay(200, units).total.d1RowsRead;
    expect(two).toBeGreaterThan(2.5 * one);
  });

  it('finds the tightest meter and the ceiling', () => {
    const day = { ...zero(), d1RowsWritten: 80_000, workerRequests: 50_000 };
    expect(worst(day)).toMatchObject({ key: 'd1RowsWritten', share: 0.8 });
    expect(fits(day)).toBe(false);
    expect(fits(day, 1)).toBe(true);
    expect(ceiling((c) => ({ ...zero(), workerRequests: c * 1000 }))).toBe(69); // 70 x 1,000 is exactly 70%, not under it
    expect(add(day, day).workerRequests).toBe(100_000);
  });

  it('every tier can be computed for the existing game and with Friends Live', () => {
    for (const tier of TIERS) {
      const total = add(existingDay(tier, units).total, friendsLiveDay(tier, 180));
      for (const [key] of METERS) expect(Number.isFinite(total[key]), `${tier} ${key}`).toBe(true);
    }
  });
});

describe('docs/RESOURCE_BUDGET.md', () => {
  it('holds exactly the tables that the measured numbers and the model give', () => {
    const doc = readFileSync(DOC_FILE, 'utf8');
    expect(fill(doc, blocks(data))).toBe(doc);
  });
});
