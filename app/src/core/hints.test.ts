import { describe, expect, it } from 'vitest';
import * as old from '../../../test/legacy/js/hints.js';
import { CLAW, createPlay, paintCells, placeDragon, tapCell, type Play } from './board';
import { MAX_HINTS, hintsLeft, pickHint, type Hint } from './hints';
import { legacyPickHint } from './hintsLegacy';
import { levelPuzzle } from './levels';
import { generate, type Puzzle } from './puzzle';
import { hashString } from './rng';
import { rateLogic } from './solver';

/** What a player does after a hint: clear a bad claw, cross out the squares, or place the dragon shown. */
function follow(play: Play, hint: Hint): Play {
  if (hint.kind === 'fixMark') return tapCell(play, hint.cells[0] as number, 0);
  if (hint.placement) return placeDragon(play, hint.cells[0] as number);
  return paintCells(play, hint.cells, 'x');
}

const isSolution = (p: Puzzle, c: number): boolean => p.solution[Math.floor(c / p.n)] === c % p.n;

describe('teaching hints', () => {
  it('on 200 campaign levels, following hints solves the board and never needs the fallback', () => {
    for (let level = 1; level <= 200; level++) {
      let play = createPlay(levelPuzzle(level), 99);
      for (let guard = 0; guard < 400 && !play.done; guard++) {
        const hint = pickHint(play);
        expect(hint, `level ${level}`).not.toBeNull();
        expect(hint?.kind, `level ${level}`).not.toBe('fallback');
        play = follow(play, hint as Hint);
      }
      expect(play.done, `level ${level}`).toBe(true);
    }
  }, 300_000);

  it('a step hint never lists a solution cell among the squares to cross out', () => {
    for (let level = 4; level <= 120; level++) {
      const puzzle = levelPuzzle(level);
      let play = createPlay(puzzle, 99);
      for (let guard = 0; guard < 400 && !play.done; guard++) {
        const hint = pickHint(play) as Hint;
        if (hint.kind === 'step' && !hint.placement) {
          for (const c of hint.cells) expect(isSolution(puzzle, c), `level ${level}`).toBe(false);
        }
        play = follow(play, hint);
      }
    }
  }, 300_000);

});

describe('hint kinds', () => {
  it('a claw on a solution cell is pointed out first', () => {
    const puzzle = levelPuzzle(10);
    const cell = (puzzle.solution[2] as number) + 2 * puzzle.n;
    const play = tapCell(createPlay(puzzle), cell, 0);
    const hint = pickHint(play);
    expect(hint?.kind).toBe('fixMark');
    expect(hint?.cells).toEqual([cell]);
    expect(hint?.textKey).toBe('hint.fixMark');
    expect(play.marks[cell]).toBe(CLAW);
  });

  it('a hint names its technique and a text key', () => {
    const hint = pickHint(createPlay(levelPuzzle(30)));
    expect(hint?.kind).toBe('step');
    expect(hint?.technique).toBe('line');
    expect(hint?.textKey).toBe('hint.line.row.colors'); // the sentence says which way the line works: a color shut in a row
    expect(hint?.speaker).toBe(hint?.highlight.regions[0]); // that color's dragon speaks
  });

  it('starts from the board as the player has it: squares scratched out by the player count', () => {
    // Level 30, row 1: scratch every square but the real one. The first hint is now that row's last open square,
    // not the deduction the solver would start an empty board with.
    const puzzle = levelPuzzle(30);
    const real = puzzle.solution[0] as number;
    const others = [...Array(puzzle.n).keys()].filter((c) => c !== real);
    const hint = pickHint(paintCells(createPlay(puzzle), others, 'x'));
    expect(hint?.textKey).toBe('hint.single.row');
    expect(hint?.cells).toEqual([real]);
    expect(hint?.placement).toBe(true);
    expect(hint?.highlight.rows).toEqual([0]);
  });

  it('has no board left that logic cannot solve, so the old fallback hint stays out of the way', () => {
    // Without the chain technique about 1 in 4 of these boards cannot be finished by logic. Chain finishes
    // every board the generator makes, so no generated board reaches the fallback hint; legacyPickHint
    // itself is covered against test/legacy/js/hints.js in the test below.
    for (let i = 0; i < 200; i++) {
      const p = generate(9, hashString('stuck-' + i));
      expect(rateLogic(p.n, p.regions).solved, `board ${i}`).toBe(true);
    }
  }, 120_000);

  it('hints are limited to three per game', () => {
    expect(MAX_HINTS).toBe(3);
    expect(hintsLeft(0)).toBe(3);
    expect(hintsLeft(2)).toBe(1);
    expect(hintsLeft(9)).toBe(0);
  });
});

describe('legacy hint equals the legacy hints.js (test/legacy/js)', () => {
  it('on scrambled in-progress states of generated boards', () => {
    for (const size of [4, 5, 6, 7]) {
      for (let seed = 1; seed <= 12; seed++) {
        const p = generate(size, seed);
        const marks: number[] = Array(size * size).fill(0);
        const order = [...p.solution.keys()].sort((a, b) => ((a * 7 + seed) % size) - ((b * 7 + seed) % size));
        for (let step = 0; step <= size; step++) {
          const input = { n: size, regions: p.regions, solution: p.solution, marks };
          expect(legacyPickHint(input)).toEqual(old.pickHint(input));
          const row = order[step];
          if (row !== undefined) marks[row * size + (p.solution[row] as number)] = 2;
        }
      }
    }
  });
});
