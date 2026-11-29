// The boards players already have, and checks on a board that do not use the game's own solver. Used by the
// frozen-board tests (shipped*.test.ts) and by tools/make-shipped-fixture.mjs. Not part of the app bundle.
import type { Puzzle } from './puzzle';

/** Campaign levels 1 to this number are shipped: each must give the same board forever. */
export const SHIPPED_LEVELS = 3250;

/** Daily dates frozen for the first daily (a 6x6 board from the date). The game began on 2026-10-29; the span starts a little before. */
export const DAILY_V1_SPAN: readonly [string, string] = ['2026-10-01', '2026-11-30'];

/** Daily dates frozen for the fair daily (size by weekday, always solvable by logic), which starts 2026-12-01. */
export const DAILY_V2_SPAN: readonly [string, string] = ['2026-12-01', '2028-12-31'];

/** Race dates frozen for the graded race board (the server's board, never the day's practice board), which starts 2026-12-01. */
export const RACE_GRADED_SPAN: readonly [string, string] = ['2026-12-01', '2027-12-31'];

/** Every date from `first` to `last` (YYYY-MM-DD, both included). */
export function datesBetween(first: string, last: string): string[] {
  const out: string[] = [];
  const end = new Date(last + 'T12:00:00Z');
  for (let d = new Date(first + 'T12:00:00Z'); d <= end; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

/** A board as one short line: the area of each square in reading order, a bar, then the dragon's column in each row. */
export const boardText = (p: Puzzle): string => p.regions.join('') + '|' + p.solution.join('');

/**
 * Every solution of a board, found the slow plain way: one column at a time, testing each new dragon against all the
 * earlier ones. The game's own counter (countSolutions) goes row by row and stops at two, so the two share no code
 * and no shortcut; when they agree the count is right.
 */
export function allSolutions(n: number, regions: readonly number[]): number[][] {
  const found: number[][] = [];
  const rowOfCol: number[] = [];
  const rowUsed = Array<boolean>(n).fill(false);
  const areaUsed = Array<boolean>(n).fill(false);
  const tryColumn = (col: number): void => {
    if (col === n) {
      const solution = Array<number>(n).fill(-1);
      rowOfCol.forEach((row, c) => (solution[row] = c));
      found.push(solution);
      return;
    }
    for (let row = 0; row < n; row++) {
      const area = regions[row * n + col] as number;
      if (rowUsed[row] || areaUsed[area]) continue;
      if (rowOfCol.some((r, c) => Math.abs(r - row) <= 1 && Math.abs(c - col) <= 1)) continue;
      rowUsed[row] = areaUsed[area] = true;
      rowOfCol.push(row);
      tryColumn(col + 1);
      rowOfCol.pop();
      rowUsed[row] = areaUsed[area] = false;
    }
  };
  tryColumn(0);
  return found;
}

/** What is wrong with a board's shape, in words; an empty list means nothing. */
export function boardFaults(p: Puzzle): string[] {
  const { n, regions, solution } = p;
  if (!Number.isInteger(n) || n < 1 || regions.length !== n * n || solution.length !== n) return ['wrong size'];
  const faults: string[] = [];
  const sizes = Array<number>(n).fill(0);
  for (const area of regions) {
    if (!Number.isInteger(area) || area < 0 || area >= n) return ['an area number out of range'];
    sizes[area] = (sizes[area] as number) + 1;
  }
  for (let area = 0; area < n; area++) {
    if (sizes[area] === 0) {
      faults.push(`area ${area} is empty`);
      continue;
    }
    // Walk the area from its first square through side-by-side neighbors; a connected area is reached whole.
    const seen = new Set([regions.indexOf(area)]);
    for (const i of seen) {
      const row = Math.floor(i / n);
      const col = i % n;
      const next = [row > 0 ? i - n : -1, row + 1 < n ? i + n : -1, col > 0 ? i - 1 : -1, col + 1 < n ? i + 1 : -1];
      for (const j of next) if (j >= 0 && regions[j] === area) seen.add(j);
    }
    if (seen.size !== sizes[area]) faults.push(`area ${area} is in more than one piece`);
  }
  if (solution.some((col) => !Number.isInteger(col) || col < 0 || col >= n)) return [...faults, 'a dragon is off the board'];
  if (new Set(solution).size !== n) faults.push('two dragons share a column');
  if (new Set(solution.map((col, row) => regions[row * n + col])).size !== n) faults.push('two dragons share an area');
  for (let row = 1; row < n; row++) {
    if (Math.abs((solution[row] as number) - (solution[row - 1] as number)) <= 1) faults.push(`the dragons in rows ${row} and ${row + 1} touch`);
  }
  return faults;
}
