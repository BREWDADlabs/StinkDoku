import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { raceDaily } from '../../app/src/core/daily.ts';
import { dailyFor, dailySolution } from '../../src/worker/daily.js';
import { storedRaceBoard } from '../../src/worker/race-board.js';

// A generator that writes down every call and refuses any date the table holds. If a request for such a date
// reached the generator, these tests would fail with its error. (tools/race-table.test.mjs proves the server has
// no other way to the generator.)
const made = [];
const make = (date) => {
  made.push(date);
  if (date >= '2026-12-01' && date <= '2036-12-31') throw new Error('the generator ran during a request for ' + date);
  return raceDaily(date);
};

describe('a race board is looked up, never made, during a request', () => {
  // The first day, each weekday of one week (Sunday is the costly 9x9), a leap day, and the last day of the table.
  const DATES = ['2026-12-01', '2026-12-06', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2028-02-29', '2036-12-31'];

  it('serves and stores the board of the table without one call to the generator', async () => {
    made.length = 0;
    for (const date of DATES) {
      const want = storedRaceBoard(date).puzzle;
      const served = await dailyFor(env, date, make);
      expect(served).toEqual({ date, n: want.n, regions: want.regions, engine: 2 });
      expect(await dailyFor(env, date, make)).toEqual(served); // the stored row, the second time
      const row = await env.DB.prepare('select n, regions, solution, engine_ver from daily_puzzles where date = ?').bind(date).first();
      expect(row).toEqual({ n: want.n, regions: JSON.stringify(want.regions), solution: JSON.stringify(want.solution), engine_ver: 2 });
    }
    expect(made).toEqual([]);
  });

  it('finds the solution of a day nobody has asked for yet without the generator', async () => {
    made.length = 0;
    expect(await dailySolution(env, '2031-07-13', make)).toEqual(storedRaceBoard('2031-07-13').puzzle.solution);
    expect(made).toEqual([]);
  });

  it('only a date outside the table is made on the spot', async () => {
    made.length = 0;
    expect((await dailyFor(env, '2026-11-29', make)).engine).toBe(1);
    expect((await dailyFor(env, '2037-01-01', make)).engine).toBe(2);
    expect(made).toEqual(['2026-11-29', '2037-01-01']);
  });
});
