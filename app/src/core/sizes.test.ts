import { describe, expect, it } from 'vitest';
import { BOARD_SIZES, isBoardSize } from './sizes';

describe('board sizes', () => {
  it('lists 5 to 9', () => {
    expect([...BOARD_SIZES]).toEqual([5, 6, 7, 8, 9]);
  });

  it('accepts only listed sizes', () => {
    expect(isBoardSize(9)).toBe(true);
    expect(isBoardSize(4)).toBe(false);
    expect(isBoardSize(10)).toBe(false);
  });
});
