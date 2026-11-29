// Region-slot dragons. Art: the storybook dragon set.
//
// The dragon in a cell is chosen by its colored AREA's palette slot (never by row/column), so
// the same colour always shows the same dragon. Smaller boards use slots 0..n-1 (the first n
// palette colours). Slot numbers here are 0-based; manifest.json (public/art) uses 1-based.
// Art is raster (512x512 WebP, transparent, each dragon centred and scaled to fit): show it at
// one CSS size with object-fit:contain — never stretch or trim per file.

export const REGION_SLOTS = 10;

/** One entry per palette slot, in palette order: Peach, Lime, Lavender, Aqua, Rose, Sky, Butter, Mint, Apricot, Periwinkle. */
export const DRAGONS = [
  { region: 'peach', family: 'blue', file: 'dragon-01-peach-blue.webp' },
  { region: 'lime', family: 'purple', file: 'dragon-02-lime-purple.webp' },
  { region: 'lavender', family: 'green', file: 'dragon-03-lavender-green.webp' },
  { region: 'aqua', family: 'red-orange', file: 'dragon-04-aqua-red-orange.webp' },
  { region: 'rose', family: 'cyan', file: 'dragon-05-rose-cyan.webp' },
  { region: 'sky', family: 'orange-peach', file: 'dragon-06-sky-orange-peach.webp' },
  { region: 'butter', family: 'periwinkle', file: 'dragon-07-butter-periwinkle.webp' },
  { region: 'mint', family: 'pink', file: 'dragon-08-mint-pink.webp' },
  { region: 'apricot', family: 'lime', file: 'dragon-09-apricot-lime.webp' },
  { region: 'periwinkle', family: 'gold', file: 'dragon-10-periwinkle-gold.webp' },
];

export const DRAGON_DIR = 'art/dragons/';

/** Palette slot (0..9) of a colored area; wraps for any region index. */
export function dragonSlot(region) {
  const r = Number.isFinite(region) ? Math.trunc(region) : 0;
  return ((r % REGION_SLOTS) + REGION_SLOTS) % REGION_SLOTS;
}

export function dragonSrc(region) {
  return DRAGON_DIR + DRAGONS[dragonSlot(region)].file;
}

/** Decorative <img> for a placed dragon (the cell's own label announces "dragon"). */
export function dragonImg(region, cls = 'tiny-dragon') {
  return `<img class="${cls}" src="${dragonSrc(region)}" alt="" draggable="false" decoding="async">`;
}

/** Every file the service worker must precache. */
export function dragonFiles() {
  return DRAGONS.map((d) => DRAGON_DIR + d.file);
}
