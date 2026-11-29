// The graded daily: the race board from RACE_GRADED_FROM, and the practice board if PRACTICE_GRADED_FROM is ever set.
import { describe, expect, it } from 'vitest';
import { GRADE_BAND, PRACTICE_GRADED_FROM, RACE_GRADED_FROM, boardShape, dailyPuzzle, dailySize, fairDaily, gradedDaily, inGrade, raceDaily } from './daily';
import { countSolutions, generate } from './puzzle';
import { hashString } from './rng';
import { rateLogic } from './solver';

// One whole week, Monday first, after the switch.
const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];

describe('the graded race board (on from 2026-12-01)', () => {
  it('starts on 2026-12-01: before it the race is the practice board, from it a graded board of its own', () => {
    expect(RACE_GRADED_FROM).toBe('2026-12-01');
    for (const date of ['2026-10-29', '2026-11-28', '2026-11-30']) {
      expect(raceDaily(date)).toEqual({ puzzle: generate(6, hashString(date)), engine: 1 });
    }
    for (const date of ['2026-12-01', '2026-12-06', '2030-01-01']) {
      expect(raceDaily(date)).toEqual({ puzzle: gradedDaily(date, 'race', dailyPuzzle(date)), engine: 2 });
    }
  });

  it('with the switch off, the race is the practice board of the day', () => {
    expect(raceDaily('2026-12-09', null)).toEqual({ puzzle: fairDaily('2026-12-09'), engine: 1 });
  });

  for (const date of WEEK) {
    it(`${date}: right size, one solution, no "what if" step, score in the day's band, never the practice board`, () => {
      const { puzzle: p } = raceDaily(date);
      const rate = rateLogic(p.n, p.regions);
      const [low, high] = GRADE_BAND[new Date(date + 'T12:00:00Z').getUTCDay()] as readonly [number, number];
      expect(p.n).toBe(dailySize(date));
      expect(countSolutions(p.n, p.regions, 2)).toMatchObject({ count: 1, first: p.solution });
      expect(rate.uses.chain).toBe(0);
      expect(rate.score).toBeGreaterThanOrEqual(low);
      expect(rate.score).toBeLessThanOrEqual(high);
      expect(boardShape(p.regions)).not.toBe(boardShape(dailyPuzzle(date).regions));
      expect(raceDaily(date).puzzle).toEqual(p); // the same every time
    });
  }

  it('is the lowest attempt that fits the grade', () => {
    for (const date of ['2026-12-01', '2026-12-05']) {
      const p = raceDaily(date).puzzle;
      for (let k = 0; ; k++) {
        const tried = generate(p.n, hashString(date + '#race#' + k));
        if (tried.regions.join() === p.regions.join()) break;
        expect(inGrade(date, tried)).toBe(false);
      }
    }
  });

  it('the second day of each size is harder than the first, and the bands of a pair do not overlap', () => {
    const band = (day: number): readonly [number, number] => GRADE_BAND[day] as readonly [number, number];
    for (const first of [1, 3, 5]) expect(band(first)[1]).toBeLessThan(band(first + 1)[0]);
    for (const [low, high] of GRADE_BAND) expect(low).toBeLessThan(high);
  });

  it('skips a board with the shape of the one to avoid, whatever its area numbers', () => {
    const date = '2026-12-08';
    const first = gradedDaily(date, 'race');
    const recolored = { ...first, regions: first.regions.map((r) => (r + 1) % first.n) };
    expect(boardShape(recolored.regions)).toBe(boardShape(first.regions));
    const next = gradedDaily(date, 'race', recolored);
    expect(boardShape(next.regions)).not.toBe(boardShape(first.regions));
    expect(inGrade(date, next)).toBe(true);
  });
});

describe('the graded practice board (built, off)', () => {
  it('is off: the practice board is the fair daily, as installed apps make it', () => {
    expect(PRACTICE_GRADED_FROM).toBeNull();
    expect(dailyPuzzle('2027-03-03')).toEqual(fairDaily('2027-03-03'));
  });

  it('from its date the practice is graded, differs from the race, and earlier days do not change', () => {
    const on = '2027-03-01';
    expect(dailyPuzzle('2027-02-28', '2026-12-01', on)).toEqual(fairDaily('2027-02-28'));
    for (const date of ['2027-03-01', '2027-03-07']) {
      const practice = dailyPuzzle(date, '2026-12-01', on);
      expect(practice).toEqual(gradedDaily(date, 'practice'));
      expect(inGrade(date, practice)).toBe(true);
      expect(boardShape(gradedDaily(date, 'race', practice).regions)).not.toBe(boardShape(practice.regions));
    }
  });
});
