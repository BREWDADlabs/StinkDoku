// Board marks.
//
// A cell holds 0 (empty), 1 (claw mark; the constant is still called X_MARK) or 2 (dragon).
// Tap an empty cell: claw mark. Tap the SAME cell again within DOUBLE_TAP_MS of that tap:
// dragon (a double-tap). Tap a claw mark any other time (a mark made by a swipe, a hint,
// an earlier session, or one whose double-tap window has expired): the mark is cleared at
// once — no dragon, no puff spent. A long-press places a dragon directly. A dragon is only ever stored once the
// puzzle (or the server, in head-to-head) has accepted it as correct, so a placed
// dragon is LOCKED: tapping or long-pressing it must change nothing — no mark, no
// sound, no history entry. Undo is the only way to remove it. Pure and unit-tested.

export const EMPTY = 0;
export const X_MARK = 1;
export const DRAGON = 2;

/**
 * @param {number} current the cell's current mark (0, 1 or 2)
 * @param {boolean} [forcePlace] long-press: go straight to a dragon
 * @returns {number|null} the next mark to apply, or null when the cell is locked
 *   (a placed dragon) and the tap must be ignored entirely.
 */
/** Window in which a second tap on the same cell counts as a double-tap. */
export const DOUBLE_TAP_MS = 400;

/**
 * Outcome of a plain tap. `lastTap` is the previous tap that CREATED a claw mark
 * ({index, t}) or null; it is only honoured for the same cell inside the window, so
 * an old tap can never turn a later tap into a dragon.
 * @returns {{next:number|null, lastTap:{index:number,t:number}|null}}
 *   next === null: locked dragon, ignore the tap entirely.
 */
export function tapOutcome(current, index, lastTap, now) {
  if (current === DRAGON) return { next: null, lastTap: null };
  if (current === EMPTY) return { next: X_MARK, lastTap: { index, t: now } };
  const dbl = !!lastTap && lastTap.index === index && now - lastTap.t >= 0 && now - lastTap.t <= DOUBLE_TAP_MS;
  return { next: dbl ? DRAGON : EMPTY, lastTap: null };
}

export function nextMark(current, forcePlace = false) {
  if (current === DRAGON) return null;
  return forcePlace ? DRAGON : (current + 1) % 3;
}

/** How-to-play line about tapping; the keyboard hint is only shown where there is a keyboard. */
export function tapHelpText(touch) {
  return 'Tap once to scratch a space, tap it later to clear it, double-tap for a dragon. Hold for dragon. Swipe across cells to scratch them.' + (touch ? '' : ' Arrows + Enter.');
}

// ---- Swipe to mark ---------------------------------------------
// Dragging across cells paints X's: a swipe that starts on an empty cell turns every empty
// cell it crosses into an X; one that starts on an X erases the X's it crosses. A placed
// dragon is never touched (and cannot start a swipe).

/** @returns {'x'|'erase'|null} what a swipe starting on a cell with this mark does. */
export function swipeMode(startMark) {
  if (startMark === EMPTY) return 'x';
  if (startMark === X_MARK) return 'erase';
  return null;
}

/** @returns {number|null} the cell's new mark, or null when the swipe leaves it unchanged. */
export function swipePaint(mark, mode) {
  if (mode === 'x' && mark === EMPTY) return X_MARK;
  if (mode === 'erase' && mark === X_MARK) return EMPTY;
  return null;
}
