// First-run walkthrough. Pure data + helpers — no DOM — so they are unit-tested.
// A fixed 4x4 example board teaches the rules one card at a time.

export const N = 4;
/** Coloured area (0-3) of each cell, row by row. */
export const REGIONS = [0, 0, 1, 1, 2, 0, 1, 1, 2, 2, 3, 3, 2, 2, 3, 3];
/** Solution: the cell index of the one dragon in each row. */
export const SOLUTION = [1, 7, 8, 14];

const row = r => [0, 1, 2, 3].map(c => r * N + c);
const col = c => [0, 1, 2, 3].map(r => r * N + c);
const region = g => REGIONS.map((x, i) => (x === g ? i : -1)).filter(i => i >= 0);

/** Card 4: with a dragon on cell 1, every cell it rules out (its row, column, area and neighbors) is scratched. */
export const RULED_OUT = [0, 2, 3, 4, 5, 6, 9, 13];

/**
 * The cards. `dragons` are shown as dragons, `hi` cells are highlighted, `bad` cells get a red ring, `marks` cells show claw marks.
 * @param {boolean} touch true on touch devices (no keyboard hint)
 */
export function walkthroughSteps(touch) {
  return [
    { icon: 'dragon', title: 'Find every dragon’s den', text: 'Each dragon wants a den of its own. Place one dragon in every row and every column.', dragons: [], hi: [...row(1), ...col(3)], bad: [] },
    { icon: 'palette', title: 'One per colored area', text: 'Every colored area gets exactly one dragon too. This area has just one dragon in it.', dragons: SOLUTION, hi: region(2), bad: [] },
    { icon: 'block', title: 'No touching', text: 'Dragons can’t be neighbors — not even diagonally. These two are too close.', dragons: [], hi: [], bad: [6, 11], tooClose: [6, 11] },
    { icon: 'claw', title: 'Mark what can’t work', text: 'Tap once to scratch a space with claw marks. Tap it again later to clear it, or double-tap for a dragon. Hold for a dragon. Swipe across cells to scratch them.' + (touch ? '' : ' Arrows + Enter.'), dragons: [1], marks: RULED_OUT, hi: [], bad: [] },
    { icon: 'puff', title: 'Puff power and hints', text: 'You have three puffs of puff power — a wrong dragon costs one. Stuck? Each game has 3 hints that rule out a space.', dragons: SOLUTION, hi: [], bad: [] },
  ];
}

/** True when the example board is a real solution (one per row, column, area; none touching). */
export function exampleIsValid() {
  const cols = new Set(SOLUTION.map(i => i % N));
  const regs = new Set(SOLUTION.map(i => REGIONS[i]));
  const rowsOk = SOLUTION.every((i, r) => Math.floor(i / N) === r);
  let touch = false;
  for (let a = 0; a < SOLUTION.length; a++) for (let b = a + 1; b < SOLUTION.length; b++) {
    const dr = Math.abs(Math.floor(SOLUTION[a] / N) - Math.floor(SOLUTION[b] / N));
    const dc = Math.abs((SOLUTION[a] % N) - (SOLUTION[b] % N));
    if (dr <= 1 && dc <= 1) touch = true;
  }
  return rowsOk && cols.size === N && regs.size === N && !touch;
}
