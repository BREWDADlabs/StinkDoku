// The practice board: the Daily screen's practice button opens this one board, the same every time, so a player can
// see how the game works. Practice records nothing (no streak, calendar, stats or badges); the Daily Race counts.
// The board is a frozen campaign level, so the shipped-board tests already pin it. Change the number here only.
import { levelPuzzle, samePuzzle } from './levels';
import type { Puzzle } from './puzzle';

/** The campaign level the practice board is taken from: stored level 43 ("Level 33"), a mid-difficulty 6x6. */
export const PRACTICE_LEVEL = 43;

/** The practice board. */
export function practicePuzzle(): Puzzle {
  return levelPuzzle(PRACTICE_LEVEL);
}

/** True when a saved board is the practice board (an older app saved another board there). */
export function isPracticeBoard(p: Partial<Puzzle> | null | undefined): boolean {
  return samePuzzle(p, practicePuzzle());
}
