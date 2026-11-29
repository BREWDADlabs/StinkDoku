// Par time: a friendly target per board size, shown on the win sheet.
// It only affects wording, never flames, progress or race ranking.

export const PAR_SECONDS: Readonly<Record<number, number>> = { 4: 20, 5: 40, 6: 75, 7: 120, 8: 180, 9: 270 };

/** Par for an n x n board, or null for sizes without one. */
export function parSeconds(n: number): number | null {
  return PAR_SECONDS[n] ?? null;
}

/** True when a finish is at or under par. */
export function underPar(seconds: number, n: number): boolean {
  const par = parSeconds(n);
  return par !== null && seconds <= par;
}
