import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { dailyFor, dailySolution } from '../../src/worker/daily.js';
import { dailyPuzzle, raceDaily } from '../../app/src/core/daily.ts';

// The Worker makes the race board with the game's own board code, so the solution it stores is the one the phone finds.
describe('the Worker uses the shared daily function', () => {
  it('before 2026-12-01 it stores and serves the practice board of the day, solution included', async () => {
    const date = '2026-08-05';
    const expected = dailyPuzzle(date);
    const served = await dailyFor(env, date);
    expect(served.n).toBe(expected.n);
    expect(served.regions).toEqual(expected.regions);
    expect(served.engine).toBe(1);
    expect(await dailySolution(env, date)).toEqual(expected.solution);
  });

  it('from 2026-12-01 it stores and serves the graded race board, which is not the practice board', async () => {
    const date = '2026-12-02';
    const expected = raceDaily(date).puzzle;
    const served = await dailyFor(env, date);
    expect(served.n).toBe(expected.n);
    expect(served.regions).toEqual(expected.regions);
    expect(served.regions).not.toEqual(dailyPuzzle(date).regions);
    expect(served.engine).toBe(2);
    expect(await dailySolution(env, date)).toEqual(expected.solution);
    const row = await env.DB.prepare('select engine_ver from daily_puzzles where date = ?').bind(date).first();
    expect(row.engine_ver).toBe(2);
  });

  it('a day already stored keeps its board, whatever the code would make now', async () => {
    const date = '2026-12-03';
    const old = dailyPuzzle(date);
    await env.DB.prepare('insert into daily_puzzles (date, n, regions, solution, engine_ver) values (?, ?, ?, ?, 1)')
      .bind(date, old.n, JSON.stringify(old.regions), JSON.stringify(old.solution)).run();
    const served = await dailyFor(env, date);
    expect(served.regions).toEqual(old.regions);
    expect(served.engine).toBe(1);
    expect(await dailySolution(env, date)).toEqual(old.solution);
  });
});
