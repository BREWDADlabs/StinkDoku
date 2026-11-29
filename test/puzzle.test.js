import { describe, it, expect } from 'vitest';
import { generate, countSolutions, levelSize, hashString } from '../src/shared/puzzle.js';
import golden from './fixtures/golden.json';

// The golden fixtures pin the output of the shared engine (see tools/make-golden.mjs).
// If any of these fail, the engine has drifted and existing players' saved levels
// would change.

describe('golden fixtures — levels 1..60', () => {
  for (const [lvl, fixture] of Object.entries(golden.levels)) {
    it(`level ${lvl} matches the frozen fixture`, () => {
      // The fixture pins the ENGINE: it uses the board size recorded in the fixture (the campaign's own
      // size bands changed when the campaign moved to start at 5x5; generate() itself did not).
      const puzzle = generate(fixture.n, hashString('level-' + lvl));
      expect(puzzle).toEqual(fixture);
      const solved = countSolutions(puzzle.n, puzzle.regions);
      expect(solved.count).toBe(1);
      expect(solved.first).toEqual(fixture.solution);
    });
  }
});

describe('golden fixtures — daily dates', () => {
  for (const [date, fixture] of Object.entries(golden.daily)) {
    it(`daily ${date} matches the frozen fixture`, () => {
      const puzzle = generate(6, hashString(date));
      expect(puzzle).toEqual(fixture);
      const solved = countSolutions(puzzle.n, puzzle.regions);
      expect(solved.count).toBe(1);
      expect(solved.first).toEqual(fixture.solution);
    });
  }
});
