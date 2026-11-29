// Checks for the "chain" technique: it is sound, a board that needs it is tier 4, and it has its hint text and lesson.
import { describe, expect, it } from 'vitest';
import { en } from '../brand/strings/en';
import { LESSONS, lessonById } from './lessons';
import { generate, type Puzzle } from './puzzle';
import { hashString } from './rng';
import { nextStep, solve } from './solver';

const isSolution = (p: Puzzle, c: number): boolean => p.solution[Math.floor(c / p.n)] === c % p.n;
const boards = (prefix: string, count: number): Puzzle[] =>
  Array.from({ length: count }, (_, i) => generate(i % 3 === 0 ? 9 : 5 + (i % 5), hashString(prefix + i)));

describe('chain technique: soundness', () => {
  it('never crosses out a solution cell and never places a wrong dragon (400 boards, sizes 5 to 9)', () => {
    let chainSteps = 0;
    for (const [i, p] of boards('chain-sound-', 400).entries()) {
      const r = solve(p.n, p.regions);
      for (const step of r.steps) {
        if (step.technique === 'chain') chainSteps++;
        if (step.place !== null) expect(isSolution(p, step.place), `board ${i}`).toBe(true);
        for (const c of step.eliminate) expect(isSolution(p, c), `board ${i} step ${step.technique}`).toBe(false);
      }
    }
    expect(chainSteps).toBeGreaterThan(50);
  }, 300_000);

  it('is sound from partly played boards too (random true dragons already placed)', () => {
    for (const [i, p] of boards('chain-partial-', 200).entries()) {
      const k = hashString('k' + i) % p.n;
      const rows = [...Array(p.n).keys()].sort((a, b) => hashString(`o${i}-${a}`) - hashString(`o${i}-${b}`)).slice(0, k);
      const dragons = rows.map((r) => r * p.n + (p.solution[r] as number));
      const step = nextStep(p.n, p.regions, dragons, Array<boolean>(p.n * p.n).fill(false));
      if (!step) continue;
      if (step.place !== null) expect(isSolution(p, step.place), `board ${i}`).toBe(true);
      for (const c of step.eliminate) expect(isSolution(p, c), `board ${i}`).toBe(false);
    }
  }, 300_000);
});

describe('chain technique: tiers, score and steps', () => {
  const found = boards('chain-grade-', 300).map((p) => ({ p, r: solve(p.n, p.regions) }));

  it('solves every 9x9 and smaller board the old four techniques could not (no board needs a guess)', () => {
    expect(found.every((f) => f.r.solved)).toBe(true);
    expect(found.filter((f) => f.r.tier === 4).length).toBeGreaterThan(10);
    expect(found.some((f) => f.r.tier === 5)).toBe(false);
  }, 300_000);

  it('tier is 4 exactly when chain was used; boards the old techniques solve are graded as before', () => {
    for (const { r } of found) {
      expect(r.tier === 4).toBe(r.uses.chain > 0);
      if (r.uses.chain === 0) expect(r.tier).toBeLessThanOrEqual(3);
    }
  });

  it('chain weighs 20 and each chain step is counted once in uses.chain', () => {
    for (const { r } of found) {
      const counted = r.steps.filter((s) => s.technique === 'chain').length;
      expect(r.uses.chain).toBe(counted);
      expect(r.score).toBe(r.uses.single + 3 * r.uses.line + 5 * r.uses.reach + 8 * r.uses.set + 20 * r.uses.chain);
    }
  });

  it('a chain step crosses out exactly one cell and explains it', () => {
    for (const { r } of found) {
      for (const s of r.steps.filter((x) => x.technique === 'chain')) {
        expect(s.place).toBeNull();
        expect(s.eliminate).toHaveLength(1);
        expect(s.because.cells).toEqual(s.eliminate);
        expect(s.because.rows).toHaveLength(1);
        expect(s.because.cols).toHaveLength(1);
        expect(s.because.regions).toHaveLength(1);
      }
    }
  });

  it('nextStep() offers chain as the hint when nothing simpler is left', () => {
    let checked = 0;
    for (const { p, r } of found) {
      const first = r.steps.findIndex((s) => s.technique === 'chain');
      if (first < 0) continue;
      const dragons: number[] = [];
      const known = Array<boolean>(p.n * p.n).fill(false);
      for (const s of r.steps.slice(0, first)) {
        if (s.place !== null) {
          dragons.push(s.place);
          known[s.place] = true;
        }
        for (const c of s.eliminate) known[c] = true;
      }
      const step = nextStep(p.n, p.regions, dragons, known);
      expect(step?.technique).toBe('chain');
      if (++checked >= 25) break;
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe('chain technique: text and lesson', () => {
  it('has a hint sentence in plain English with no em dash', () => {
    const text = (en as Record<string, string>)['hint.chain'];
    expect(typeof text).toBe('string');
    expect(text).not.toContain('—');
    expect(text?.length).toBeGreaterThan(20);
  });

  it('has a Dragon School lesson, last in the list, that needs exactly chain (tier 4)', () => {
    expect(LESSONS[LESSONS.length - 1]?.id).toBe('chain');
    const lesson = lessonById('chain');
    expect(lesson?.tier).toBe(4);
    const strings = en as Record<string, string>;
    for (const key of ['school.chain.name', 'school.chain.body']) expect(strings[key], key).toBeTruthy();
    expect(strings['school.intro']).toContain('Five');
  });
});
