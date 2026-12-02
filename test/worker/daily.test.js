import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { dailyFor } from '../../src/worker/daily.js';
import golden from '../fixtures/golden.json';
import { dailySize } from '../../app/src/core/daily';

describe('GET /api/v1/daily/today', () => {
  it('generates the same regions as the golden fixture for a fixed date', async () => {
    const daily = await dailyFor(env, '2026-11-02');
    expect(daily.n).toBe(6);
    expect(daily.regions).toEqual(golden.daily['2026-11-02'].regions);
    expect(daily.engine).toBe(1);
  });

  it('caches the puzzle in D1 and stays identical on repeat', async () => {
    await dailyFor(env, '2026-11-03');
    const row = await env.DB.prepare('select count(*) as c from daily_puzzles where date = ?').bind('2026-11-03').first();
    expect(row.c).toBe(1);
    const again = await dailyFor(env, '2026-11-03');
    expect(again.regions).toEqual(golden.daily['2026-11-03'].regions);
  });

  it('the Daily board is 6x6 on Monday and Tuesday, 7x7 on Wednesday and Thursday, 8x8 on Friday and Saturday, 9x9 on Sunday', async () => {
    // One week of fixed dates (2026-12-07 is a Monday), so the check does not depend on the day it runs.
    const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    const sizes = [];
    for (const date of week) sizes.push((await dailyFor(env, date)).n);
    expect(sizes).toEqual([6, 6, 7, 7, 8, 8, 9]);
    expect(week.map(dailySize)).toEqual(sizes);
  }, 120_000);

  it('returns exactly date, engine, n, regions and serverNow, and never the solution', async () => {
    const res = await SELF.fetch('https://example.com/api/v1/daily/today');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.solution).toBeUndefined();
    expect(Object.keys(body).sort()).toEqual(['date', 'engine', 'n', 'regions', 'serverNow']);
    expect(body.n).toBe(dailySize(body.date)); // the size follows the weekday (below), so it is not the same every day
    expect(body.regions).toHaveLength(body.n * body.n);
    expect(typeof body.serverNow).toBe('number');
  });
});
