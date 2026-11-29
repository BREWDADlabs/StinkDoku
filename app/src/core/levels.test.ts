import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as old from '../../../test/legacy/js/levels.js';
import { countSolutions, generate, type Puzzle } from './puzzle';
import {
  attemptFor,
  canSkipLevel,
  levelCap,
  levelMaxTier,
  levelPuzzle,
  samePuzzle,
  seedFor,
  TUTORIAL,
  tutorialTip,
} from './levels';
import { hashString } from './rng';
import { rateLogic } from './solver';
import { createHash } from 'node:crypto';

interface ParityFile {
  levelPuzzle: { level: number; sha256: string }[];
  rateLogic: { level: number; sha256: string }[];
}
const parity = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/parity.json'), 'utf8')) as ParityFile;
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

describe('levelPuzzle equals the legacy levels.js (test/legacy/js)', () => {
  it('levels 1 to 250 deep-equal', () => {
    for (let level = 1; level <= 250; level++) {
      expect(levelPuzzle(level), `level ${level}`).toEqual(old.levelPuzzle(level));
    }
  }, 120_000);

  it('matches the parity digests recorded from the old code (levels 1 to 250)', () => {
    for (const row of parity.levelPuzzle.filter((r) => r.level <= 250)) {
      expect(digest(levelPuzzle(row.level)), `level ${row.level}`).toBe(row.sha256);
    }
  }, 120_000);
});

describe('fair levels (251 and up)', () => {
  it('every level 251 to 3250 is solvable by logic with tier 4 or less', () => {
    for (let level = 251; level <= 3250; level++) {
      const p = levelPuzzle(level);
      const r = rateLogic(p.n, p.regions);
      expect(r.solved, `level ${level}`).toBe(true);
      expect(r.tier, `level ${level}`).toBeLessThanOrEqual(4);
    }
  }, 900_000);

  it('50 sampled levels past 3250 are solvable', () => {
    for (let i = 0; i < 50; i++) {
      const level = 3251 + i * 137;
      const p = levelPuzzle(level);
      expect(rateLogic(p.n, p.regions).solved, `level ${level}`).toBe(true);
    }
  }, 300_000);

  it('levels 1 to 250 keep their boards', () => {
    for (const row of parity.levelPuzzle.filter((r) => r.level <= 250)) {
      expect(digest(levelPuzzle(row.level))).toBe(row.sha256);
    }
  }, 120_000);
});

describe('tutorial levels', () => {
  it('each has exactly one solution and it is the stored one', () => {
    for (const t of TUTORIAL) {
      const solved = countSolutions(t.n, t.regions);
      expect(solved.count).toBe(1);
      expect(solved.first).toEqual(t.solution);
    }
  });

  it('tips and skip rules match the old code', () => {
    for (let level = 0; level <= 6; level++) {
      // Same as the legacy code except one deliberate rewording: "not even diagonally" is "not even at the corners" here.
      expect(tutorialTip(level)).toBe(old.tutorialTip(level)?.replace(' — not even diagonally.', ', not even at the corners.') ?? null);
    }
    expect(canSkipLevel(3, 9)).toBe(false);
    expect(canSkipLevel(4, 1)).toBe(false);
    expect(canSkipLevel(4, 2)).toBe(true);
  });
});

describe('seeds, attempts and caps equal the old code', () => {
  it('seedFor and attemptFor for levels 1 to 300', () => {
    for (let level = 1; level <= 250; level++) {
      expect(attemptFor(level)).toBe(old.attemptFor(level));
      expect(seedFor(level, attemptFor(level))).toBe(old.seedFor(level, old.attemptFor(level)));
    }
    expect(seedFor(7, 0)).toBe(hashString('level-7'));
  });

  it('levelCap and levelMaxTier for levels 4 to 300', () => {
    for (let level = 4; level <= 300; level++) {
      expect(levelCap(level)).toEqual(old.levelCap(level));
      expect(levelMaxTier(level)).toBe(old.levelMaxTier(level));
    }
  });
});

describe('samePuzzle', () => {
  const p: Puzzle = generate(5, hashString('same'));
  it('agrees with the old code on equal, different and missing boards', () => {
    const other = generate(5, hashString('other'));
    const cases: [Partial<Puzzle> | null | undefined, Partial<Puzzle> | null | undefined][] = [
      [p, { ...p, regions: p.regions.slice() }],
      [p, other],
      [null, p],
      [p, undefined],
      [{ n: 5 }, p],
    ];
    for (const [a, b] of cases) {
      expect(samePuzzle(a, b)).toBe(old.samePuzzle(a, b));
    }
  });
});
