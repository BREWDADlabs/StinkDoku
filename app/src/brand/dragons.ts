// The nine dragons, one per colored area, with the character traits the game shows on the Dragons screen.
// The dragon in a cell is chosen by its colored AREA's palette slot, never by row or column, so the
// same color always shows the same dragon. Smaller boards use slots 0..n-1. Palette slots are 0-based; the art
// files and art/manifest.json use 1-based ART slots, 01 to 09: the palette slot + 1 (artSlots.ts is the one place
// that converts). A file is named dragon-NN-<region>-<accent>.
import { slotKey, type AnimData } from './animMath';
import { REGION_SLOTS, STAGE_STEP, artSlot, paletteSlot, slotOfArtKey } from './artSlots';

export { REGION_SLOTS };
const DRAGON_DIR = 'art/dragons/';

export interface DragonInfo {
  /** 1-based ART slot number, as in the file name and the art manifest: the palette slot + 1 (artSlots.ts). */
  slot: number;
  /** The colored area the dragon stands on. */
  region: string;
  /** The dragon's own color family (its accent). */
  accent: string;
  /** The region color (same as --region-N in tokens.css). */
  color: string;
  /** One-line personality. */
  trait: string;
  /** The dragon's real flaw and the thing they are still learning. */
  flaw: string;
  learning: string;
  file: string;
}

/** One entry per palette slot, in palette order. */
export const DRAGONS: readonly DragonInfo[] = [
  { slot: 1, region: 'peach', accent: 'blue', color: '#f6d7ab', trait: 'The one who ends up in charge.', flaw: 'Does too much alone.', learning: 'Asking for help and letting others lead.', file: 'dragon-01-peach-blue.webp' },
  { slot: 2, region: 'lime', accent: 'purple', color: '#d6e7af', trait: 'The slow starter.', flaw: 'Hard to get started, and hates being rushed.', learning: 'That slow is not failing.', file: 'dragon-02-lime-purple.webp' },
  { slot: 3, region: 'lavender', accent: 'green', color: '#e0d4f3', trait: 'The question-asker.', flaw: 'Starts ten things and finishes few.', learning: 'Finishing what they start.', file: 'dragon-03-lavender-green.webp' },
  { slot: 4, region: 'aqua', accent: 'red-orange', color: '#b4e2df', trait: 'The one who wants to get better.', flaw: 'Rushes and makes careless errors.', learning: 'Losing well and enjoying practice.', file: 'dragon-04-aqua-red-orange.webp' },
  { slot: 5, region: 'rose', accent: 'cyan', color: '#f2c4d2', trait: 'The joker.', flaw: 'Cannot be serious when it matters.', learning: 'That it is okay to say how they really feel.', file: 'dragon-05-rose-cyan.webp' },
  { slot: 6, region: 'sky', accent: 'orange-peach', color: '#c3ddf2', trait: 'The caretaker.', flaw: 'Gives so much they get tired and never ask for anything.', learning: 'Resting and accepting help.', file: 'dragon-06-sky-orange-peach.webp' },
  { slot: 7, region: 'butter', accent: 'periwinkle', color: '#f3e7a5', trait: 'The careful checker.', flaw: 'Freezes for fear of a mistake.', learning: 'That mistakes are how you learn.', file: 'dragon-07-butter-periwinkle.webp' },
  { slot: 8, region: 'mint', accent: 'gold', color: '#c7e8cb', trait: 'The one who celebrates.', flaw: 'Needs the applause.', learning: 'Enjoying a quiet win with nobody watching.', file: 'dragon-08-mint-gold.webp' },
  { slot: 9, region: 'apricot', accent: 'lime', color: '#edbea5', trait: 'The self-reliant one.', flaw: 'Will not ask for help, even when stuck.', learning: 'That help is not giving up.', file: 'dragon-09-apricot-lime.webp' },
];

/** Palette slot (0..8) of a colored area; wraps for any region index. */
export const dragonSlot = paletteSlot;

/** 1-based art slot of a colored area's dragon (the number in its file names). */
export const dragonArtSlot = artSlot;

export function dragonInfo(region: number): DragonInfo {
  return DRAGONS[dragonSlot(region)] as DragonInfo;
}

/** Still picture of the dragon for a region. */
export function dragonSrc(region: number): string {
  return DRAGON_DIR + dragonInfo(region).file;
}

/** The path of every dragon still, in palette order. */
export function dragonFiles(): string[] {
  return DRAGONS.map((d) => DRAGON_DIR + d.file);
}

/** The start of every file name of a colored area's dragon: 'dragon-08-mint-gold'. */
export const dragonStem = (region: number): string => dragonInfo(region).file.replace(/\.webp$/, '');

/**
 * Animation data with only the sheets of this game's dragons. A copy of anim.json cached from an earlier version can
 * have another dragon under a key (key '08' was once a serpent, `dragon-08-mint-pink_*`): an entry whose sheets are
 * not named after the dragon of its slot (a young stage: its adult) is left out, so that dragon shows its still
 * instead of someone else's animation or a file that is gone. Keys that are no dragon (an old '10') are left as they
 * are; nothing reads them.
 */
export function ownAnim(data: AnimData): AnimData {
  const slots: AnimData['slots'] = {};
  for (const [key, entry] of Object.entries(data.slots ?? {})) {
    const slot = slotOfArtKey(key);
    const own = slot === null || Object.values(entry?.clips ?? {}).every((c) => typeof c?.img === 'string' && c.img.startsWith(dragonStem(slot % STAGE_STEP)));
    if (own) slots[key] = entry;
  }
  return { ...data, slots };
}

/** Clip names that exist for a slot in the loaded animation data (empty for dragons without animation). */
export function availableClips(data: AnimData | null, slot: number): string[] {
  return Object.keys(data?.slots[slotKey(dragonSlot(slot))]?.clips ?? {});
}
