// Forgiving swipes: a finger is not a ruler. Three allowances, all pure so they can be tested:
//  - a finger that runs off the edge of the board still counts for the nearest square on the edge;
//  - a finger that wobbles a little over a line stays on the square it was on (it must go SLACK of a square past
//    the line before the neighbor counts);
//  - a fast swipe that jumps squares between two readings still covers the squares in between.

/** How far past a line (in squares) the finger must go before the next square counts. */
const SLACK = 0.22;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** One axis: the position in squares (0..n), and the row or column the finger was on (null at the first touch). */
function axis(pos: number, n: number, last: number | null): number {
  const at = clamp(Math.floor(pos), 0, n - 1);
  if (last === null || at === last) return at;
  // Still within SLACK of the square it was on: stay there.
  if (pos > last - SLACK && pos < last + 1 + SLACK) return last;
  return at;
}

/** The square for a point given in squares from the board's top left corner (may lie outside the board). */
export function cellAtPoint(x: number, y: number, n: number, last: number | null): number {
  const row = axis(y, n, last === null ? null : Math.floor(last / n));
  const col = axis(x, n, last === null ? null : last % n);
  return row * n + col;
}

/** The squares on the straight line from one square to another, without the first, ending on the second. */
export function lineCells(from: number, to: number, n: number): number[] {
  const r0 = Math.floor(from / n);
  const c0 = from % n;
  const dr = Math.floor(to / n) - r0;
  const dc = (to % n) - c0;
  const steps = Math.max(Math.abs(dr), Math.abs(dc));
  const out: number[] = [];
  for (let s = 1; s <= steps; s += 1) {
    const cell = Math.round(r0 + (dr * s) / steps) * n + Math.round(c0 + (dc * s) / steps);
    if (out[out.length - 1] !== cell) out.push(cell);
  }
  return out;
}
