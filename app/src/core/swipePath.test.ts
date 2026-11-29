import { describe, expect, it } from 'vitest';
import { cellAtPoint, lineCells } from './swipePath';

describe('forgiving swipes', () => {
  it('a finger off the edge counts for the nearest square on the edge', () => {
    expect(cellAtPoint(9.8, 6.5, 9, null)).toBe(6 * 9 + 8);
    expect(cellAtPoint(-3, 12, 9, null)).toBe(8 * 9);
  });
  it('a small wobble over a line stays on the square the finger was on', () => {
    const last = 3 * 9 + 8; // row 3, last column
    expect(cellAtPoint(7.9, 4.5, 9, last)).toBe(4 * 9 + 8); // moved down, drifted a little left: same column
    expect(cellAtPoint(7.5, 4.5, 9, last)).toBe(4 * 9 + 7); // clearly in the next column
    expect(cellAtPoint(8.5, 4.1, 9, last)).toBe(last); // barely over the line below: not yet
  });
  it('a fast swipe covers the squares it jumped', () => {
    expect(lineCells(0, 27, 9)).toEqual([9, 18, 27]);
    expect(lineCells(0, 20, 9)).toEqual([10, 20]);
    expect(lineCells(5, 5, 9)).toEqual([]);
  });
});
