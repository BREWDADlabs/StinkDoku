import { describe, expect, it } from 'vitest';
import { CLAW, createPlay, DRAGON, placeDragon, tapCell, type Play } from './board';
import { coachStep, isCoachLevel, isTipLevel } from './coach';
import { levelPuzzle } from './levels';
import { rng } from './rng';

const play = (level: number) => createPlay(levelPuzzle(level));

describe('coach', () => {
  it('points at squares on levels 1 to 3, gives a tip without a square on levels 4 to 10, and says nothing after that', () => {
    expect([0, 1, 2, 3, 4, 50].map(isCoachLevel)).toEqual([false, true, true, true, false, false]);
    expect([3, 4, 10, 11].map(isTipLevel)).toEqual([false, true, true, false]);
    expect(coachStep(4, play(4))).toEqual({ kind: 'tip', cell: -1, textKey: 'coach.tip4' });
    expect(coachStep(10, play(10))?.textKey).toBe('coach.tip10');
    expect(coachStep(11, play(11))).toBeNull();
    expect(coachStep(null, play(1))).toBeNull();
  });
  it('points at a solution square, top row first', () => {
    for (const level of [1, 2, 3]) {
      const p = play(level);
      const step = coachStep(level, p);
      expect(step?.kind).toBe('place');
      expect(step?.cell).toBe(p.puzzle.solution[0]! );
    }
  });
  it('uses the color wording on level 2 and moves down a row after a placement', () => {
    const p = play(2);
    expect(coachStep(2, p)?.textKey).toBe('coach.colors');
    const next = placeDragon(p, coachStep(2, p)!.cell);
    expect(next.marks.filter((m) => m === DRAGON)).toHaveLength(1);
    const step = coachStep(2, next)!;
    expect(step.cell).toBe(p.puzzle.n + p.puzzle.solution[1]!);
    expect(step.textKey).toBe('coach.colorsNext');
  });
});

describe('the coach on level 3', () => {
  it('level 3 teaches no touching with a square that only touching rules out, then praises the scratch', () => {
    let p = play(3);
    const n = p.puzzle.n;
    expect(coachStep(3, p)).toEqual({ kind: 'place', cell: 4, textKey: 'coach.rows' });
    p = placeDragon(p, 4);
    // Nothing touches the first dragon at a corner except its own area, so there is no scratch to praise yet.
    expect(coachStep(3, p)).toEqual({ kind: 'place', cell: n + 2, textKey: 'coach.rowsNext' });
    p = placeDragon(p, n + 2);
    const touch = coachStep(3, p)!;
    expect(touch).toEqual({ kind: 'scratch', cell: 2 * n + 1, textKey: 'coach.touch' });
    // The example square is out only because it touches: no dragon shares its row, its column or its area.
    const dragons = [4, n + 2];
    for (const d of dragons) {
      expect(Math.floor(d / n)).not.toBe(Math.floor(touch.cell / n));
      expect(d % n).not.toBe(touch.cell % n);
      expect(p.puzzle.regions[d]).not.toBe(p.puzzle.regions[touch.cell]);
    }
    expect(dragons.some((d) => Math.abs(Math.floor(d / n) - Math.floor(touch.cell / n)) === 1 && Math.abs((d % n) - (touch.cell % n)) === 1)).toBe(true);
    p = tapCell(p, touch.cell, 0);
    expect(coachStep(3, p)).toEqual({ kind: 'place', cell: 2 * n, textKey: 'coach.scratched' });
  });
});

describe('the coach, played through', () => {
  it('each coached level teaches its own rule and can be finished by doing what the coach says', () => {
    const said: Record<number, string[]> = {};
    for (const level of [1, 2, 3]) {
      let p = play(level);
      said[level] = [];
      for (let turn = 0; turn < 20 && !p.done; turn++) {
        const step = coachStep(level, p)!;
        said[level]!.push(step.textKey);
        p = step.kind === 'place' ? placeDragon(p, step.cell) : tapCell(p, step.cell, 0);
      }
      expect(p.done, `level ${level}`).toBe(true);
      expect(p.wrongs ?? 0, `level ${level}`).toBe(0);
    }
    expect(said[1], 'no tip said twice, and the dots are explained').toEqual(['coach.rows', 'coach.rowsNext', 'coach.dots', 'coach.rowsMore', 'coach.rowsLast']);
    expect(said[2]).toEqual(['coach.colors', 'coach.colorsNext', 'coach.dots', 'coach.colorsMore', 'coach.rowsLast']);
    expect(said[3]).toEqual(['coach.rows', 'coach.rowsNext', 'coach.touch', 'coach.scratched', 'coach.scratched', 'coach.scratched']);
  });
  it('a scratch on the square the next dragon belongs on is cleared first, on every coached level', () => {
    for (const level of [1, 2, 3]) {
      let p = play(level);
      const real = coachStep(level, p)!.cell;
      p = tapCell(p, real, 0);
      expect(coachStep(level, p)).toEqual({ kind: 'clear', cell: real, textKey: 'coach.clear' });
      p = tapCell(p, real, 5000);
      expect(coachStep(level, p)).toMatchObject({ kind: 'place', cell: real });
    }
  });
});

describe('the coach against a learner who taps anything', () => {
  it('whatever a learner taps, the coach never points at a wrong square and its way always finishes the board', () => {
    const random = rng(3);
    for (let game = 0; game < 300; game++) {
      const level = 1 + (game % 3);
      let p: Play = { ...play(level), forgiving: true };
      const cells = p.puzzle.n * p.puzzle.n;
      for (let turn = 0; turn < 200 && !p.done; turn++) {
        const step = coachStep(level, p)!;
        const real = p.puzzle.solution[Math.floor(step.cell / p.puzzle.n)] === step.cell % p.puzzle.n;
        expect(step.kind === 'scratch' ? !real && p.marks[step.cell] === 0 : real, `level ${level} ${step.textKey}`).toBe(true);
        expect(p.marks[step.cell], `level ${level}`).toBe(step.kind === 'clear' ? CLAW : 0);
        const roll = random();
        const other = Math.floor(random() * cells);
        if (roll < 0.25) p = tapCell(p, other, turn * 1000); // a stray scratch (or un-scratch) anywhere
        else if (roll < 0.35) p = placeDragon(p, other); // a stray dragon: wrong ones are forgiven in the tutorial
        else p = step.kind === 'place' ? placeDragon(p, step.cell) : tapCell(p, step.cell, turn * 1000);
        expect(p.lost).toBe(false);
      }
      expect(p.done, `game ${game}`).toBe(true);
    }
  });
});

describe('the coach at the end', () => {
  it('goes quiet when the board is won', () => {
    let p = play(1);
    for (let i = 0; i < p.puzzle.n; i++) p = placeDragon(p, i * p.puzzle.n + p.puzzle.solution[i]!);
    expect(coachStep(1, p)).toBeNull();
  });
});
