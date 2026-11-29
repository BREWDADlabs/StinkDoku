/** Board sizes used by the campaign (5x5 to 9x9). */
export const BOARD_SIZES = [5, 6, 7, 8, 9] as const;

export type BoardSize = (typeof BOARD_SIZES)[number];

export function isBoardSize(n: number): n is BoardSize {
  return (BOARD_SIZES as readonly number[]).includes(n);
}
