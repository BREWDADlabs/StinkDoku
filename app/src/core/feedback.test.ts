import { describe, expect, it } from 'vitest';
import { applyHint, createPlay, longPress, paintCells, placeDragon, redo, tapCell, undo, type Play } from './board';
import { diffPlay, lineCells, wrongReason } from './feedback';
import { levelPuzzle } from './levels';
import type { Puzzle } from './puzzle';

// Golden level 1 (4x4): solution [2, 0, 3, 1].
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const RIGHT = (row: number): number => row * 4 + (PUZZLE.solution[row] ?? 0);
const fresh = (): Play => createPlay(PUZZLE);

describe('wrongReason: says why when a placed dragon makes it visible', () => {
  const withDragon = (index: number): Play => placeDragon(fresh(), index);

  it('touching, including the corners, comes first', () => {
    const play = withDragon(RIGHT(0)); // cell 2
    expect(wrongReason(play, 5)).toBe('touch'); // diagonal below-left
    expect(wrongReason(play, 3)).toBe('touch'); // next to it
  });

  it('the same row and the same column', () => {
    const play = withDragon(RIGHT(1)); // cell 4: row 1, column 0
    expect(wrongReason(play, 7)).toBe('row');
    expect(wrongReason(play, 12)).toBe('col'); // row 3, column 0
  });

  it('the same color, when nothing else shows it (found on a real 6x6 board)', () => {
    const p = levelPuzzle(40);
    let found = 0;
    for (let row = 0; row < p.n && !found; row++) {
      const d = row * p.n + (p.solution[row] as number);
      const play = { ...createPlay(p), marks: createPlay(p).marks.map((_, i) => (i === d ? (2 as const) : (0 as const))) };
      for (let i = 0; i < p.n * p.n; i++) {
        const sameArea = p.regions[i] === p.regions[d] && i !== d;
        const touching = Math.abs(Math.floor(i / p.n) - row) <= 1 && Math.abs((i % p.n) - (d % p.n)) <= 1;
        if (sameArea && !touching && Math.floor(i / p.n) !== row && i % p.n !== d % p.n) {
          expect(wrongReason(play, i)).toBe('color');
          found++;
        }
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it('with nothing to point at it is null (the generic line is used)', () => {
    expect(wrongReason(fresh(), 5)).toBeNull();
    expect(wrongReason(withDragon(RIGHT(0)), 13)).toBeNull();
  });
});

describe('diffPlay', () => {
  it('a placed dragon: placed, then the row, column and area it completes, and the win on the last one', () => {
    const next = placeDragon(fresh(), RIGHT(0));
    const events = diffPlay(fresh(), next, RIGHT(0));
    expect(events.map((e) => e.type)).toEqual(['placed', 'lineDone']);
    const line = events[1];
    expect(line?.type === 'lineDone' && line.cells).toEqual(lineCells(next, RIGHT(0)));
    let play = fresh();
    for (let row = 0; row < 3; row++) play = placeDragon(play, RIGHT(row));
    const last = placeDragon(play, RIGHT(3));
    expect(diffPlay(play, last, RIGHT(3)).map((e) => e.type)).toEqual(['placed', 'lineDone', 'win']);
  });

  it('lineDone covers the whole row, the whole column and the whole area', () => {
    const cells = lineCells(placeDragon(fresh(), 5), 5); // row 1, column 1, area 0
    for (const k of [4, 5, 6, 7, 1, 9, 13]) expect(cells).toContain(k);
    for (const k of [5, 6, 9, 10]) expect(cells).toContain(k); // area 0 squares
    expect(new Set(cells).size).toBe(cells.length);
  });

  it('a wrong dragon: one wrong event with its reason and the color slot, and lost on the last puff', () => {
    const base = placeDragon(fresh(), RIGHT(0));
    const wrong = placeDragon(base, 5);
    expect(diffPlay(base, wrong, 5)).toEqual([{ type: 'wrong', index: 5, reason: 'touch', slot: PUZZLE.regions[5] }]);
    let play = fresh();
    for (const c of [0, 1]) play = placeDragon(play, c); // two wrong dragons
    const final = placeDragon(play, 5);
    expect(diffPlay(play, final, 5).map((e) => e.type)).toEqual(['wrong', 'lost']);
  });

  it('claws and erasing', () => {
    const scratched = tapCell(fresh(), 5, 0);
    expect(diffPlay(fresh(), scratched, 5)).toEqual([{ type: 'claw' }]);
    const cleared = tapCell(scratched, 5, 5000);
    expect(diffPlay(scratched, cleared, 5)).toEqual([{ type: 'erase' }]);
    expect(diffPlay(fresh(), paintCells(fresh(), [0, 1, 2], 'x'))).toEqual([{ type: 'claw' }]);
    expect(diffPlay(fresh(), paintCells(fresh(), [0, 1, 2], 'x'), undefined, 'swipe')).toEqual([{ type: 'claw', swipe: true }]);
  });

  it('undo, redo and hints', () => {
    const play = tapCell(fresh(), 5, 0);
    expect(diffPlay(play, undo(play), undefined, 'undo')).toEqual([{ type: 'undo' }]);
    expect(diffPlay(undo(play), redo(undo(play)), undefined, 'redo')).toEqual([{ type: 'redo' }]);
    expect(diffPlay(fresh(), applyHint(fresh()))).toEqual([{ type: 'hint' }]);
  });

  it('a change that does nothing gives no events', () => {
    expect(diffPlay(fresh(), longPress(placeDragon(fresh(), RIGHT(0)), RIGHT(0)), RIGHT(0))).toEqual([
      { type: 'placed', index: RIGHT(0) },
      { type: 'lineDone', index: RIGHT(0), cells: expect.any(Array) },
    ]);
    expect(diffPlay(fresh(), fresh())).toEqual([]);
  });
});
