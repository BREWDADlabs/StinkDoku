// The ambient layer on Home: a handful of small sprites that drift behind and beside the dragons. By day
// (morning and day) leaves and a butterfly, in the evening a leaf and the first fireflies, at night fireflies and stars. Never
// more than six at a time. They are moved by CSS (game/home/homeAnim.css), none takes a tap, and with Reduce motion there are none.
import type { Band } from './clipPlayer';

export type SpriteKind = 'leaf-a' | 'leaf-b' | 'leaf-c' | 'butterfly' | 'firefly' | 'star';

export interface Sprite {
  kind: SpriteKind;
  /** Where it starts, in percent of the Home picture's box (it drifts from there). */
  x: number;
  y: number;
  /** Seconds for one loop, and how far into it it starts (a negative delay), so no two are alike. */
  dur: number;
  delay: number;
}

/** Most sprites on screen at once. */
export const MAX_SPRITES = 6;

const SET: Record<Band, readonly Sprite[]> = {
  morning: [
    { kind: 'leaf-a', x: 6, y: 4, dur: 17, delay: -3 },
    { kind: 'leaf-b', x: 88, y: 0, dur: 21, delay: -11 },
    { kind: 'leaf-c', x: 46, y: -4, dur: 19, delay: -7 },
    { kind: 'butterfly', x: 64, y: 40, dur: 13, delay: -5 },
  ],
  day: [
    { kind: 'leaf-a', x: 10, y: 2, dur: 18, delay: -9 },
    { kind: 'leaf-b', x: 80, y: -2, dur: 22, delay: -2 },
    { kind: 'leaf-c', x: 40, y: 0, dur: 16, delay: -13 },
    { kind: 'butterfly', x: 24, y: 36, dur: 14, delay: -6 },
  ],
  evening: [
    { kind: 'leaf-b', x: 84, y: 2, dur: 20, delay: -8 },
    { kind: 'firefly', x: 14, y: 44, dur: 6, delay: -1 },
    { kind: 'firefly', x: 58, y: 24, dur: 7, delay: -4 },
    { kind: 'firefly', x: 90, y: 56, dur: 8, delay: -2 },
  ],
  night: [
    { kind: 'firefly', x: 10, y: 50, dur: 6, delay: -2 },
    { kind: 'firefly', x: 52, y: 30, dur: 7, delay: -5 },
    { kind: 'firefly', x: 88, y: 58, dur: 8, delay: -3 },
    { kind: 'star', x: 20, y: 4, dur: 4, delay: -1 },
    { kind: 'star', x: 62, y: -2, dur: 5, delay: -3 },
    { kind: 'star', x: 82, y: 10, dur: 6, delay: -2 },
  ],
};

/** The sprites for a time of day. */
export const spritesFor = (band: Band): readonly Sprite[] => SET[band];

/** The file for a sprite (the butterfly has two, open and half closed, that the page switches between). */
export const spriteFiles = (kind: SpriteKind): string[] => (kind === 'butterfly' ? ['butterfly-open', 'butterfly-closed'] : [kind]).map((n) => `art/ui/ambient/${n}.webp`);
