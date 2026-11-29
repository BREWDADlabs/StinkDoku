import { describe, expect, it } from 'vitest';
import { levelPuzzle as oldLevelPuzzle, rateLogic as oldRate } from '../../../test/legacy/js/levels.js';
import { generate, type Puzzle } from './puzzle';
import { hashString } from './rng';
import { nextStep, rateLogic, solve } from './solver';

const isSolution = (p: Puzzle, c: number): boolean => p.solution[Math.floor(c / p.n)] === c % p.n;

/** The old engine has no chain technique: where it solved the board the new result must equal it (chain unused); where it could not, the new solver must need chain (tier 4) or still fail (tier 5). */
function expectSameAsOld(n: number, regions: number[], label: string): void {
  const a = rateLogic(n, regions);
  const b = oldRate(n, regions);
  if (b.solved) {
    const { chain, ...uses } = a.uses;
    expect(chain, label).toBe(0);
    expect({ ...a, uses }, label).toEqual(b);
  } else {
    expect(a.tier, label).toBeGreaterThanOrEqual(4);
  }
}

describe('rateLogic equals the legacy levels.js (test/legacy/js)', () => {
  it('campaign levels 4 to 250 give the same {solved, tier, score, uses}', () => {
    for (let level = 4; level <= 250; level++) {
      const p = oldLevelPuzzle(level) as { n: number; regions: number[] };
      expectSameAsOld(p.n, p.regions, `level ${level}`);
    }
  }, 120_000);

  it('1,000 generated boards (sizes 5 to 9) give the same result', () => {
    for (let i = 0; i < 1000; i++) {
      const p = generate(5 + (i % 5), hashString('solver-' + i));
      expectSameAsOld(p.n, p.regions, `board ${i}`);
    }
  }, 120_000);
});

describe('recorded steps', () => {
  it('every deduction is sound: placed cells are solution cells, crossed-out cells are not', () => {
    for (let i = 0; i < 200; i++) {
      const p = generate(5 + (i % 5), hashString('steps-' + i));
      for (const step of solve(p.n, p.regions).steps) {
        if (step.place !== null) expect(isSolution(p, step.place), `board ${i}`).toBe(true);
        for (const c of step.eliminate) expect(isSolution(p, c), `board ${i}`).toBe(false);
      }
    }
  }, 120_000);

  it('replaying the steps from an empty board places every solution dragon', () => {
    let checked = 0;
    for (let i = 0; i < 200; i++) {
      const p = generate(5 + (i % 5), hashString('replay-' + i));
      const r = solve(p.n, p.regions);
      if (!r.solved) continue;
      checked++;
      const placed = r.steps.flatMap((step) => (step.place === null ? [] : [step.place]));
      expect(placed.length, `board ${i}`).toBe(p.n);
      expect(placed.every((c) => isSolution(p, c)), `board ${i}`).toBe(true);
    }
    expect(checked).toBeGreaterThan(0);
  }, 120_000);

  it('nextStep returns a dragon or a step that crosses out an unknown cell', () => {
    for (let i = 0; i < 100; i++) {
      const p = generate(6, hashString('next-' + i));
      const known = Array<boolean>(p.n * p.n).fill(false);
      const step = nextStep(p.n, p.regions, [], known);
      expect(step).not.toBeNull();
      const useful = step?.place !== null || (step?.eliminate.some((c) => known[c] !== true) ?? false);
      expect(useful).toBe(true);
    }
  });
});
