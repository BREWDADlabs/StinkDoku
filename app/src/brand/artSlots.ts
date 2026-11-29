// The one place that turns a colored area into the number in its dragon's file names.
//
// A PALETTE slot is the 0-based index of a colored area's color (--region-N in tokens.css); a board of size n uses
// palette slots 0..n-1, and boards are at most 9 x 9, so there are nine. An ART slot is the 1-based number in the art
// file names and in anim.json ('dragon-08-mint-gold', key '08'). The nine dragons are numbered 01 to 09 with no gap,
// so the art slot is the palette slot + 1. Everything that turns a palette slot into a file name or an anim.json key
// goes through this module, so the rule lives in one place.
//
// A copy of anim.json cached from an earlier version can have the pocket dragon (the eighth) under key '10' and no
// '08'. Key '10' is no dragon here (slotOfArtKey gives null), so with such a copy the eighth dragon simply has no
// animation and shows its still.

/** How many dragons, colored areas and palette slots there are. */
export const REGION_SLOTS = 9;

/** A young dragon's slot is its adult slot plus this for each life stage (animMath.stageSlot); art keys step the same way. */
export const STAGE_STEP = 10;

/** Palette slot (0..8) of any region index or slot number; wraps, and anything that is not a number is slot 0. */
export function paletteSlot(region: number): number {
  const r = Number.isFinite(region) ? Math.trunc(region) : 0;
  return ((r % REGION_SLOTS) + REGION_SLOTS) % REGION_SLOTS;
}

/** The 1-based art slot of a palette slot (wraps like paletteSlot): 0 -> 1, 7 -> 8, 8 -> 9. */
export const artSlot = (palette: number): number => paletteSlot(palette) + 1;

/** Two digits, as in the file names: 3 -> '03'. */
export const two = (n: number): string => String(n).padStart(2, '0');

/**
 * The anim.json key of a slot: a palette slot, plus STAGE_STEP per life stage for a young dragon. 0 -> '01',
 * 7 -> '08', 12 (the hatchling of palette slot 2) -> '13', 17 -> '18'. A slot that is no dragon gives '00', which
 * no data has.
 */
export function artKey(slot: number): string {
  const s = slot | 0;
  return s < 0 || s % STAGE_STEP >= REGION_SLOTS ? '00' : two(s + 1);
}

/** The slot an anim.json key belongs to (the reverse of artKey), or null for a key that is no dragon ('10', '20', 'x'). */
export function slotOfArtKey(key: string): number | null {
  const n = /^\d+$/.test(key) ? parseInt(key, 10) : 0;
  return n < 1 || (n - 1) % STAGE_STEP >= REGION_SLOTS ? null : n - 1;
}

/** The slots the animation data has, in slot order; keys that are no dragon are left out. */
export function slotsOfKeys(keys: readonly string[]): number[] {
  return keys
    .map(slotOfArtKey)
    .filter((s): s is number => s !== null)
    .sort((a, b) => a - b);
}
