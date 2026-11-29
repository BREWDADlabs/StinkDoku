/**
 * Which of the three painted claw marks (a, b or c) a square wears. A stable hash of its row and column, so the same square
 * always shows the same drawing (no flicker when the board redraws) and a board does not read as a pattern.
 */
export function clawVariant(row: number, col: number): 'a' | 'b' | 'c' {
  let h = Math.imul(row + 1, 0x9e3779b1) ^ Math.imul(col + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return (['a', 'b', 'c'] as const)[(h >>> 0) % 3] as 'a' | 'b' | 'c';
}
