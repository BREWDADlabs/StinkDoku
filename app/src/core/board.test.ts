import { describe, expect, it } from 'vitest';
import {
  CLAW,
  DRAGON,
  EMPTY,
  UNDO_LIMIT,
  applyHint,
  createPlay,
  doubleTapCell,
  isWon,
  longPress,
  markOf,
  paintCells,
  swipeMarks,
  placeDragon,
  redo,
  secondWind,
  swipeMode,
  tapCell,
  undo,
  type Play,
} from './board';
import type { Puzzle } from './puzzle';

// Golden level 1 (4x4): solution[row] is the dragon's column in that row.
const PUZZLE: Puzzle = {
  n: 4,
  regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2],
  solution: [2, 0, 3, 1],
};
const RIGHT = (row: number): number => row * 4 + (PUZZLE.solution[row] ?? 0);
const WRONG = (row: number): number => row * 4 + (((PUZZLE.solution[row] ?? 0) + 1) % 4);
const T0 = 1_000_000;

function fresh(): Play {
  return createPlay(PUZZLE);
}

describe('taps and claws', () => {
  it('empty -> claw, claw -> cleared, dragon is locked against a tap', () => {
    let p = tapCell(fresh(), 5, T0);
    expect(markOf(p, 5)).toBe(CLAW);
    p = tapCell(p, 5, T0 + 5000);
    expect(markOf(p, 5)).toBe(EMPTY);
    const dragon = placeDragon(fresh(), RIGHT(0));
    expect(markOf(dragon, RIGHT(0))).toBe(DRAGON);
    expect(tapCell(dragon, RIGHT(0), T0)).toBe(dragon);
  });

  it('a double-tap inside the window on a claw places a dragon', () => {
    let p = tapCell(fresh(), RIGHT(0), T0);
    p = doubleTapCell(p, RIGHT(0), T0 + 150);
    expect(markOf(p, RIGHT(0))).toBe(DRAGON);
    expect(p.puffs).toBe(3);
  });

  it('a double-tap after the window is a single tap that clears the claw', () => {
    let p = tapCell(fresh(), RIGHT(0), T0);
    p = doubleTapCell(p, RIGHT(0), T0 + 801);
    expect(markOf(p, RIGHT(0))).toBe(EMPTY);
  });

  it('a second press held longer than the first is still a double-tap (the lifts are further apart than the presses)', () => {
    let p = tapCell(fresh(), RIGHT(0), T0);
    p = doubleTapCell(p, RIGHT(0), T0 + 480);
    expect(markOf(p, RIGHT(0))).toBe(DRAGON);
  });

  it('a claw from a swipe or a saved game clears on one tap, never a dragon', () => {
    const p = paintCells(fresh(), [RIGHT(1)], 'x');
    expect(markOf(doubleTapCell(p, RIGHT(1), T0), RIGHT(1))).toBe(EMPTY);
  });

  it('clearing consumes the pending tap, so the next tap is a claw, not a dragon', () => {
    let p = tapCell(fresh(), 7, T0);
    p = tapCell(p, 7, T0 + 2000);
    expect(markOf(p, 7)).toBe(EMPTY);
    p = doubleTapCell(p, 7, T0 + 2100);
    expect(markOf(p, 7)).toBe(CLAW);
    expect(markOf(doubleTapCell(p, 7, T0 + 5000), 7)).toBe(EMPTY);
  });

  it('a recent tap on a different cell never turns this tap into a dragon', () => {
    const p = doubleTapCell(tapCell(fresh(), 3, T0), 7, T0 + 100);
    expect(markOf(p, 7)).toBe(CLAW);
    expect(markOf(p, 3)).toBe(CLAW);
  });

  it('a clock that went backwards is not a double-tap', () => {
    let p = tapCell(fresh(), 7, T0);
    p = doubleTapCell(p, 7, T0 - 50);
    expect(markOf(p, 7)).toBe(EMPTY);
  });
});

describe('dragons, puffs and the win', () => {
  it('a long-press places a dragon from empty', () => {
    expect(markOf(longPress(fresh(), RIGHT(2)), RIGHT(2))).toBe(DRAGON);
  });

  it('a wrong dragon costs one puff and stores no mark', () => {
    const p = placeDragon(fresh(), WRONG(0));
    expect(p.puffs).toBe(2);
    expect(markOf(p, WRONG(0))).toBe(EMPTY);
    expect(p.lost).toBe(false);
  });

  it('three wrong dragons lose the level', () => {
    let p = fresh();
    for (let row = 0; row < 3; row++) p = placeDragon(p, WRONG(row));
    expect(p.puffs).toBe(0);
    expect(p.lost).toBe(true);
  });

  it('placing every right dragon wins; isWon checks the solution cells', () => {
    let p = fresh();
    for (let row = 0; row < 4; row++) p = placeDragon(p, RIGHT(row));
    expect(isWon(p)).toBe(true);
    expect(p.done).toBe(true);
    expect(tapCell(p, 0, T0)).toBe(p);
  });
});

describe('swipe painting', () => {
  it('picks paint or erase from the start cell, and never a dragon', () => {
    expect(swipeMode(EMPTY)).toBe('x');
    expect(swipeMode(CLAW)).toBe('erase');
    expect(swipeMode(DRAGON)).toBeNull();
  });

  it('paints empty cells in x mode and clears claws in erase mode, leaving dragons alone', () => {
    let p = placeDragon(fresh(), RIGHT(0));
    p = paintCells(p, [0, 1, RIGHT(0)], 'x');
    expect([markOf(p, 0), markOf(p, 1), markOf(p, RIGHT(0))]).toEqual([CLAW, CLAW, DRAGON]);
    p = paintCells(p, [0, 1, RIGHT(0)], 'erase');
    expect([markOf(p, 0), markOf(p, 1), markOf(p, RIGHT(0))]).toEqual([EMPTY, EMPTY, DRAGON]);
  });

  it('a whole swipe is one undo step', () => {
    const p = paintCells(fresh(), [0, 1, 2, 3], 'x');
    expect(p.undo).toHaveLength(1);
    expect(markOf(undo(p), 2)).toBe(EMPTY);
  });
});

describe('undo, redo and hints', () => {
  it('undo restores marks but never puffs or hints', () => {
    let p = tapCell(fresh(), 4, T0);
    p = placeDragon(p, WRONG(0));
    p = applyHint(p);
    const back = undo(p);
    expect(markOf(back, 4)).toBe(EMPTY);
    expect(back.puffs).toBe(2);
    expect(back.hintsUsed).toBe(1);
  });

  it('redo replays an undone step; a new action clears redo', () => {
    let p = tapCell(fresh(), 4, T0);
    p = redo(undo(p));
    expect(markOf(p, 4)).toBe(CLAW);
    p = tapCell(undo(p), 9, T0 + 1);
    expect(p.redo).toEqual([]);
  });

  it('the undo stack keeps at most UNDO_LIMIT steps', () => {
    let p = fresh();
    for (let i = 0; i < UNDO_LIMIT + 10; i++) p = tapCell(p, i % 16, T0 + i * 1000);
    expect(p.undo).toHaveLength(UNDO_LIMIT);
  });

  it('applyHint counts a hint and changes nothing else', () => {
    const p = applyHint(fresh());
    expect(p.hintsUsed).toBe(1);
    expect(p.marks).toEqual(fresh().marks);
  });
});

describe('second wind', () => {
  const lost = (): Play => {
    let p = fresh();
    for (let row = 0; row < 3; row++) p = placeDragon(p, WRONG(row));
    return p;
  };

  it('a lost game goes on with one puff, once', () => {
    const next = secondWind(lost());
    expect(next.lost).toBe(false);
    expect(next.puffs).toBe(1);
    expect(next.secondWindUsed).toBe(true);
    expect(secondWind({ ...next, lost: true })).toEqual({ ...next, lost: true });
  });

  it('does nothing when the game is not lost or already won', () => {
    const running = fresh();
    expect(secondWind(running)).toBe(running);
    const won = { ...fresh(), done: true, lost: true };
    expect(secondWind(won)).toBe(won);
  });

  it('with one puff left a wrong dragon loses again', () => {
    const again = placeDragon(secondWind(lost()), WRONG(3));
    expect(again.lost).toBe(true);
  });
});

describe('a swipe still under the finger', () => {
  it('shows a claw on each empty square it has covered, and leaves dragons and the saved marks alone', () => {
    const marks = [0, 0, 2, 1] as const;
    expect(swipeMarks(marks, [0, 1, 2, 3], 'x')).toEqual([1, 1, 2, 1]);
    expect(marks).toEqual([0, 0, 2, 1]);
  });

  it('takes the claw off each scratched square it has covered when it started on a claw', () => {
    expect(swipeMarks([1, 1, 2, 0, 1], [0, 1, 2, 3], 'erase')).toEqual([0, 0, 2, 0, 1]);
  });

  it('is the saved marks themselves when no swipe is under way', () => {
    const marks = [0, 1, 2] as const;
    expect(swipeMarks(marks, [], 'x')).toBe(marks);
    expect(swipeMarks(marks, [0, 1], null)).toBe(marks);
  });
});
