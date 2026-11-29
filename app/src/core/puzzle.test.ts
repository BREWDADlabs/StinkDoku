import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as old from '../../../src/shared/puzzle.js';
import { countSolutions, generate, levelSize, todayUTC, type Puzzle } from './puzzle';
import { hashString } from './rng';

interface Golden {
  levels: Record<string, Puzzle>;
  daily: Record<string, Puzzle>;
}

const golden = JSON.parse(
  readFileSync(resolve(process.cwd(), 'test/fixtures/golden.json'), 'utf8'),
) as Golden;

describe('golden fixtures: levels', () => {
  for (const [lvl, fixture] of Object.entries(golden.levels)) {
    it(`level ${lvl} matches the frozen fixture`, () => {
      const puzzle = generate(fixture.n, hashString('level-' + lvl));
      expect(puzzle).toEqual(fixture);
      const solved = countSolutions(puzzle.n, puzzle.regions);
      expect(solved.count).toBe(1);
      expect(solved.first).toEqual(fixture.solution);
    });
  }
});

describe('golden fixtures: daily dates', () => {
  for (const [date, fixture] of Object.entries(golden.daily)) {
    it(`daily ${date} matches the frozen fixture`, () => {
      expect(generate(6, hashString(date))).toEqual(fixture);
    });
  }
});

describe('generate() equals the shared JavaScript copy (src/shared/puzzle.js)', () => {
  it('matches for 2,000 seeds across sizes 5 to 9', () => {
    for (let i = 0; i < 2000; i++) {
      const n = 5 + (i % 5);
      const seed = hashString('x' + i);
      expect(generate(n, seed)).toEqual(old.generate(n, seed));
    }
  }, 300_000);
});

describe('countSolutions and helpers', () => {
  it('matches the old counter on a generated board', () => {
    const p = generate(7, hashString('count'));
    expect(countSolutions(7, p.regions, 5)).toEqual(old.countSolutions(7, p.regions, 5));
  });

  it('levelSize bands', () => {
    expect([levelSize(1), levelSize(25), levelSize(26), levelSize(160), levelSize(161)]).toEqual([5, 5, 6, 8, 9]);
  });

  it('todayUTC is a YYYY-MM-DD string', () => {
    expect(todayUTC()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
