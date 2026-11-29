// Par time: a friendly target per board size, shown on the win screen.
// Pure — no DOM. Tune PAR_SECONDS from real play data; it only affects wording, never
// stars, progress or race ranking.

export const PAR_SECONDS = { 4: 20, 5: 40, 6: 75, 7: 120, 8: 180, 9: 270 };

/** Par for an n×n board, or null for sizes without one. */
export function parSeconds(n) {
  return PAR_SECONDS[n] ?? null;
}

/** True when a clean-enough finish is at or under par. */
export function underPar(seconds, n) {
  const par = parSeconds(n);
  return par !== null && seconds <= par;
}
