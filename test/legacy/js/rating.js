// Flame ratings (build 11) — replace the old stars. Pure helpers, unit-tested.
//
// The scoring rule is unchanged: 3 = three puffs left and no hints, 2 = at least two puffs and at
// most one hint, otherwise 1 (see win() in index.html). Saved data and the sync payload keep
// the field name `stars`; only what the player sees and hears changed. Puff power is a separate
// thing (lives) with its own icon and label and is never shown as a rating.

export const MAX_FLAMES = 3;
// Drawn flame (24px grid): outer shape + inner glow. Earned = filled orange, unearned = hollow outline (CSS .flame.on/.off).
export const FLAME_OUTER = 'M12.3 2.2c.6 3.2 2.3 4.6 3.9 6.4 1.5 1.7 2.6 3.5 2.6 6 0 3.9-3 6.9-6.8 6.9s-6.8-3-6.8-6.9c0-2.3 1-4.2 2.3-5.7.2 1.5.8 2.6 1.9 3.2-.3-3.8.8-7.4 2.9-9.9z';
export const FLAME_INNER = 'M12 20.2c-1.9 0-3.3-1.4-3.3-3.3 0-1.7 1.1-2.8 2.1-4 .4.9.9 1.4 1.6 1.7.1-1.2.5-2.2 1.1-2.9 1 1.5 1.8 3.1 1.8 5.1 0 2-1.4 3.4-3.3 3.4z';
export const PERFECT_HEADLINE = 'You’re on fire!';
export const DEFAULT_HEADLINE = 'All tucked in!';

/** Clamp to a whole number of earned flames, 0..3. */
export function flameCount(n) {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(MAX_FLAMES, v));
}

/** Screen-reader label, e.g. "2 of 3 flames". */
export function flamesLabel(n) {
  return `${flameCount(n)} of ${MAX_FLAMES} flames`;
}

/** Win-sheet headline: the perfect result gets "You’re on fire!". */
export function flameHeadline(n) {
  return flameCount(n) >= MAX_FLAMES ? PERFECT_HEADLINE : DEFAULT_HEADLINE;
}

/**
 * Three flames, earned ones filled and the rest a hollow outline (fill, not just hue, tells them apart).
 * The wrapper is a single image for assistive tech; the <svg>s are decorative.
 */
export function flameLine(n, cls = 'flames') {
  const k = flameCount(n);
  const img = (earned) =>
    `<svg class="flame ${earned ? 'on' : 'off'}" viewBox="0 0 24 24" aria-hidden="true"><path class="fo" d="${FLAME_OUTER}"/><path class="fi" d="${FLAME_INNER}"/></svg>`;
  let out = '';
  for (let i = 1; i <= MAX_FLAMES; i++) out += img(i <= k);
  return `<span class="${cls}" role="img" aria-label="${flamesLabel(k)}">${out}</span>`;
}

/** Share-sheet emoji row (one 🔥 per earned flame). */
export function flameEmoji(n) {
  return '🔥'.repeat(Math.max(1, flameCount(n)));
}
