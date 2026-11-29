// The boards players already have never change. This regenerates every campaign level and every daily date in the
// frozen span and compares each with test/fixtures/shipped-boards.json, square for square. It also proves each board
// fair without the game's own solver: exactly one solution, found by a separate plain search; the stored solution is
// that one; no two dragons touch; every colored area is in one piece and not empty.
// A failure here means a change altered a shipped board. Fix the change. Never regenerate the fixture to make it pass.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boardShape, dailyPuzzle, dailySize, inGrade, raceDaily } from './daily';
import { levelPuzzle } from './levels';
import { countSolutions, levelSize, type Puzzle } from './puzzle';
import { DAILY_V1_SPAN, DAILY_V2_SPAN, RACE_GRADED_SPAN, SHIPPED_LEVELS, allSolutions, boardFaults, boardText, datesBetween } from './shipped';
import { solve } from './solver';

interface Frozen {
  levels: string[];
  dailyV1: string[];
  dailyV2: string[];
  raceGraded: string[];
}
const frozen = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/shipped-boards.json'), 'utf8')) as Frozen;

/** Everything a shipped board must be; returns the faults in words so one run lists every bad board. */
function faultsOf(name: string, p: Puzzle, want: string | undefined): string[] {
  const faults = boardFaults(p);
  if (boardText(p) !== want) faults.push('differs from the frozen board');
  const all = allSolutions(p.n, p.regions);
  if (all.length !== 1) faults.push(`${all.length} solutions`);
  else if (all[0]?.join() !== p.solution.join()) faults.push('the stored solution is not the real one');
  if (countSolutions(p.n, p.regions).count !== 1) faults.push("the game's own counter disagrees");
  return faults.map((f) => `${name}: ${f}`);
}

describe('shipped boards are frozen and fair', () => {
  it('the fixture covers every shipped level and date', () => {
    expect(frozen.levels).toHaveLength(SHIPPED_LEVELS);
    expect(frozen.dailyV1).toHaveLength(datesBetween(...DAILY_V1_SPAN).length);
    expect(frozen.dailyV2).toHaveLength(datesBetween(...DAILY_V2_SPAN).length);
    expect(frozen.raceGraded).toHaveLength(datesBetween(...RACE_GRADED_SPAN).length);
  });

  it('every campaign level 1 to 3250 is the frozen board, with one solution', () => {
    const faults: string[] = [];
    for (let level = 1; level <= SHIPPED_LEVELS; level++) {
      const p = levelPuzzle(level);
      if (p.n !== levelSize(level)) faults.push(`level ${level}: wrong board size`);
      faults.push(...faultsOf(`level ${level}`, p, frozen.levels[level - 1]));
    }
    expect(faults).toEqual([]);
  }, 900_000);

  it('every first-daily date (6x6, to 2026-11-30) is the frozen board, with one solution', () => {
    const faults: string[] = [];
    datesBetween(...DAILY_V1_SPAN).forEach((date, i) => {
      const p = dailyPuzzle(date, null);
      if (p.n !== 6) faults.push(`${date}: wrong board size`);
      faults.push(...faultsOf(date, p, frozen.dailyV1[i]));
    });
    expect(faults).toEqual([]);
  }, 120_000);

  it('every fair-daily date (from 2026-12-01) is the frozen board, with one solution, sized by weekday, solved by logic', () => {
    const faults: string[] = [];
    datesBetween(...DAILY_V2_SPAN).forEach((date, i) => {
      const p = dailyPuzzle(date); // the switch as it ships: DAILY_V2_FROM
      if (p.n !== dailySize(date)) faults.push(`${date}: wrong board size`);
      if (!solve(p.n, p.regions).solved) faults.push(`${date}: needs a guess`);
      faults.push(...faultsOf(date, p, frozen.dailyV2[i]));
    });
    expect(faults).toEqual([]);
  }, 300_000);

  it('every graded race date (from 2026-12-01) is the frozen board, with one solution, in its grade, and not the practice board', () => {
    const faults: string[] = [];
    datesBetween(...RACE_GRADED_SPAN).forEach((date, i) => {
      const { puzzle: p, engine } = raceDaily(date); // the switch as it ships: RACE_GRADED_FROM
      if (engine !== 2 || p.n !== dailySize(date)) faults.push(`${date}: wrong engine or board size`);
      if (!inGrade(date, p)) faults.push(`${date}: outside the day's grade`);
      if (boardShape(p.regions) === boardShape(dailyPuzzle(date).regions)) faults.push(`${date}: the same board as the practice`);
      faults.push(...faultsOf(date, p, frozen.raceGraded[i]));
    });
    expect(faults).toEqual([]);
  }, 300_000);

  it('the switch between the two dailies is where the fixture says', () => {
    expect(boardText(dailyPuzzle('2026-11-30'))).toBe(frozen.dailyV1[frozen.dailyV1.length - 1]);
    expect(boardText(dailyPuzzle('2026-12-01'))).toBe(frozen.dailyV2[0]);
  });
});

describe('the separate checker itself', () => {
  it('counts every solution of a board with more than one', () => {
    // One area per row: any dragons that do not touch and do not share a column will do. 4x4 has exactly two.
    const rows4 = [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3];
    expect(allSolutions(4, rows4).map((s) => s.join('')).sort()).toEqual(['1302', '2031']);
    expect(countSolutions(4, rows4, 9).count).toBe(2);
  });

  it('finds none where none exists', () => {
    expect(allSolutions(3, [0, 0, 0, 1, 1, 1, 2, 2, 2])).toEqual([]);
  });

  it('names a split area, an empty area and touching dragons', () => {
    const split = { n: 3, regions: [0, 1, 0, 1, 1, 1, 2, 2, 2], solution: [0, 2, 1] };
    expect(boardFaults(split)).toContain('area 0 is in more than one piece');
    const empty = { n: 3, regions: [0, 0, 0, 1, 1, 1, 1, 1, 1], solution: [0, 2, 1] };
    expect(boardFaults(empty)).toContain('area 2 is empty');
    expect(boardFaults({ n: 3, regions: [0, 0, 0, 1, 1, 1, 2, 2, 2], solution: [0, 1, 2] })).toContain('the dragons in rows 1 and 2 touch');
  });
});
