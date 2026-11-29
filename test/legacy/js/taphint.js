// One-time hint for new players: a single tap only scratches a square with claw marks; a dragon needs a double tap
// (or a long press). The walkthrough says so, but nothing on the board did, so people who skipped it got stuck.
// Pure helpers, no DOM. New module on purpose (cached old modules are never asked for a name they do not export).

export const KEY_TAPHINT = 'stinky-taphint';
export const TAP_HINT_TEXT = 'Tip: double-tap a square to place a dragon.';

/**
 * Show the hint once, on the second claw mark, to someone who has never placed a dragon.
 * @param {number} clawMarks claw marks on the board including the one just made
 * @param {number|undefined} dragonsEverPlaced lifetime dragons placed (data.stats.wins)
 * @param {unknown} alreadyShown the stored flag
 */
export function tapHintDue(clawMarks, dragonsEverPlaced, alreadyShown) {
  if (alreadyShown) return false;
  if (Number(dragonsEverPlaced) > 0) return false;
  return Number(clawMarks) >= 2;
}
