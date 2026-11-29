import { describe, expect, it } from 'vitest';
import { DAILY_V2_FROM, dailyPuzzle, dailySize, fairDaily } from './daily';
import { countSolutions, generate } from './puzzle';
import { hashString } from './rng';
import { rateLogic } from './solver';

describe('the fair daily (on from 2026-12-01)', () => {
  it('starts on 2026-12-01: days before keep the old 6x6 board, that day and later are fair', () => {
    expect(DAILY_V2_FROM).toBe('2026-12-01');
    for (const date of ['2026-11-16', '2026-11-24', '2026-11-30']) expect(dailyPuzzle(date)).toEqual(generate(6, hashString(date)));
    for (const date of ['2026-12-01', '2026-12-06', '2030-01-01']) expect(dailyPuzzle(date)).toEqual(fairDaily(date));
  });
  it('size by weekday: Mon-Tue 6, Wed-Thu 7, Fri-Sat 8, Sun 9', () => {
    const week = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];
    expect(week.map(dailySize)).toEqual([6, 6, 7, 7, 8, 8, 9]);
  });
  it('before its start date nothing changes; from it, the board is the fair one', () => {
    expect(dailyPuzzle('2026-11-17', '2026-11-18')).toEqual(generate(6, hashString('2026-11-17')));
    expect(dailyPuzzle('2026-11-18', '2026-11-18')).toEqual(fairDaily('2026-11-18'));
    expect(dailyPuzzle('2026-11-19', '2026-11-18')).toEqual(fairDaily('2026-11-19'));
  });
  for (const date of ['2026-11-16', '2026-11-18', '2026-11-20', '2026-11-22']) {
    it(`${date}: the right size, one solution, solved by logic, and the lowest attempt that is`, () => {
      const p = fairDaily(date);
      expect(p.n).toBe(dailySize(date));
      expect(countSolutions(p.n, p.regions, 2)).toMatchObject({ count: 1, first: p.solution });
      expect(rateLogic(p.n, p.regions).solved).toBe(true);
      expect(fairDaily(date)).toEqual(p); // the same every time
      let k = 0;
      while (!(generate(p.n, hashString(date + '#' + k)).regions.join() === p.regions.join())) k++;
      for (let lower = 0; lower < k; lower++) {
        const earlier = generate(p.n, hashString(date + '#' + lower));
        expect(rateLogic(earlier.n, earlier.regions).solved).toBe(false);
      }
    });
  }
});
