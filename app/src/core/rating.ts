// Flame ratings. Pure helpers. 3 = three puffs left and no hints,
// 2 = at least two puffs and at most one hint, otherwise 1. Saved data keeps the field name `stars`.
// The drawn flame is the Flames component (brand/ui); only the paths and wording live here.

export const MAX_FLAMES = 3;
export const FLAME_OUTER =
  'M12.3 2.2c.6 3.2 2.3 4.6 3.9 6.4 1.5 1.7 2.6 3.5 2.6 6 0 3.9-3 6.9-6.8 6.9s-6.8-3-6.8-6.9c0-2.3 1-4.2 2.3-5.7.2 1.5.8 2.6 1.9 3.2-.3-3.8.8-7.4 2.9-9.9z';
export const FLAME_INNER =
  'M12 20.2c-1.9 0-3.3-1.4-3.3-3.3 0-1.7 1.1-2.8 2.1-4 .4.9.9 1.4 1.6 1.7.1-1.2.5-2.2 1.1-2.9 1 1.5 1.8 3.1 1.8 5.1 0 2-1.4 3.4-3.3 3.4z';
export const PERFECT_HEADLINE = 'You’re on fire!';
const DEFAULT_HEADLINE = 'All tucked in!';

/** Clamp to a whole number of earned flames, 0..3. */
export function flameCount(n: unknown): number {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(MAX_FLAMES, v));
}

/** Screen-reader label, e.g. "2 of 3 flames". */
export function flamesLabel(n: unknown): string {
  return `${flameCount(n)} of ${MAX_FLAMES} flames`;
}

/** Win-sheet headline: the perfect result gets "You’re on fire!". */
export function flameHeadline(n: unknown): string {
  return flameCount(n) >= MAX_FLAMES ? PERFECT_HEADLINE : DEFAULT_HEADLINE;
}

/** Share-sheet emoji row (one 🔥 per earned flame, at least one). */
export function flameEmoji(n: unknown): string {
  return '🔥'.repeat(Math.max(1, flameCount(n)));
}
