// Daily-race scoring.
//
// The ranked time is the real (server-measured) time plus a small penalty for every
// hint and every wrong dragon, so a hint-free clean run beats an equally fast run that
// leaned on hints. The raw time is always kept and shown next to the penalty.
// Pure: shared by the Worker (ranking SQL) and the client (display).

export const HINT_PENALTY_MS = 10_000;
export const MISTAKE_PENALTY_MS = 5_000;

const count = n => Math.max(0, Math.trunc(Number(n) || 0));

export const penaltyMs = (hints, mistakes) => count(hints) * HINT_PENALTY_MS + count(mistakes) * MISTAKE_PENALTY_MS;
export const adjustedMs = (elapsedMs, hints, mistakes) => count(elapsedMs) + penaltyMs(hints, mistakes);

/** SQL expression for a `daily_results` row aliased `r` (constants are module integers, not user input). */
export const ADJUSTED_SQL = `(r.elapsed_ms + r.hints * ${HINT_PENALTY_MS} + r.mistakes * ${MISTAKE_PENALTY_MS})`;
