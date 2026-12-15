import { describe, expect, it } from 'vitest';
import { createPlay, placeDragon } from './board';
import { clashCells } from './feedback';
import type { Puzzle } from './puzzle';

// Golden level 1 (4x4): solution [2, 0, 3, 1]. A wrong dragon is shown next to the dragons that make it wrong.
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const play = (...cells: number[]) => cells.reduce((p, c) => placeDragon(p, c), createPlay(PUZZLE));

describe('clashCells: the placed dragons that make a dragon wrong', () => {
  it('touching: the dragons next to it, corners included', () => {
    expect(clashCells(play(2), 5, 'touch')).toEqual([2]);
    expect(clashCells(play(2, 13), 6, 'touch')).toEqual([2]);
  });
  it('the same row, the same column and the same color', () => {
    expect(clashCells(play(4), 7, 'row')).toEqual([4]);
    expect(clashCells(play(4), 12, 'col')).toEqual([4]);
    expect(clashCells(play(2), 10, 'color')).toEqual([2]);
  });
  it('never includes the wrong square itself, and says nothing without a reason', () => {
    expect(clashCells(play(4, 11), 7, 'row')).toEqual([4]);
    expect(clashCells(play(4), 7, null)).toEqual([]);
  });
});
