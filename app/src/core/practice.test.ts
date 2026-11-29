import { describe, expect, it } from 'vitest';
import { levelPuzzle } from './levels';
import { PRACTICE_LEVEL, isPracticeBoard, practicePuzzle } from './practice';
import { solve } from './solver';
import { dailyPuzzle } from './daily';

describe('the practice board', () => {
  it('is one frozen 6x6 campaign level, the same board on every call', () => {
    expect(practicePuzzle()).toEqual(levelPuzzle(PRACTICE_LEVEL));
    expect(practicePuzzle()).toEqual(practicePuzzle());
    expect(practicePuzzle().n).toBe(6);
  });
  it('is solved by logic alone, with no "what if" step and no advanced technique', () => {
    const p = practicePuzzle();
    const r = solve(p.n, p.regions);
    expect(r.solved).toBe(true);
    expect(r.uses.set + r.uses.chain).toBe(0);
  });
  it('tells the practice board from a daily board, and a size-only saved board is not taken for it', () => {
    expect(isPracticeBoard(practicePuzzle())).toBe(true);
    expect(isPracticeBoard(dailyPuzzle('2026-11-17'))).toBe(false);
    expect(isPracticeBoard(undefined)).toBe(false);
  });
});
