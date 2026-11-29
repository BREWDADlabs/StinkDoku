// Daily-race scoring. The ranked time is the real time plus a penalty for every hint and every wrong
// dragon. The server keeps its own copy of these rules (src/shared/scoring.js).

export const HINT_PENALTY_MS = 10_000;
export const MISTAKE_PENALTY_MS = 5_000;

const count = (n: unknown): number => Math.max(0, Math.trunc(Number(n) || 0));

export const penaltyMs = (hints: unknown, mistakes: unknown): number =>
  count(hints) * HINT_PENALTY_MS + count(mistakes) * MISTAKE_PENALTY_MS;

export const adjustedMs = (elapsedMs: unknown, hints: unknown, mistakes: unknown): number =>
  count(elapsedMs) + penaltyMs(hints, mistakes);
