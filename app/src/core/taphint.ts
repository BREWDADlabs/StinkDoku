// One-time hint for new players: a single tap only scratches a square with claw
// marks; a dragon needs a double tap. Pure helpers, no DOM.
export const KEY_TAPHINT = 'stinky-taphint';
export const TAP_HINT_TEXT = 'Tip: double-tap a square to place a dragon.';

/**
 * Show the hint once, on the second claw mark, to someone who has never placed a dragon.
 * @param clawMarks claw marks on the board including the one just made
 * @param dragonsEverPlaced lifetime dragons placed (stats.wins)
 * @param alreadyShown the stored flag
 */
export function tapHintDue(clawMarks: unknown, dragonsEverPlaced: unknown, alreadyShown: unknown): boolean {
  if (alreadyShown) return false;
  if (Number(dragonsEverPlaced) > 0) return false;
  return Number(clawMarks) >= 2;
}
