// The painted marks: flames, puffs, claw marks, the tile texture and the flame flicker strip; and the page
// decorations (the ground and the corner leaf).
// The look is in marks.css and decor.css, and it is applied only for a group that has really loaded
// (`<html data-pics="...">`, set by artWatch.ts), so a picture that is missing or broken leaves the plain drawings
// (the inline flames and puffs, the claw SVGs).
import { type ArtGroup, type ArtHost, watchGroups, whenIdle } from './artWatch';

const PATH = '/art/ui/marks/';
const DECOR = '/art/ui/decor/';
export const CLAW_VARIANTS = ['a', 'b', 'c'] as const;
export type ClawVariant = (typeof CLAW_VARIANTS)[number];

/** The claw mark file for a variant in a theme (cream in dark mode). */
export const clawUrl = (v: ClawVariant, dark: boolean): string => `${PATH}claw-${v}${dark ? '-dark' : ''}.webp`;

const GROUPS: ArtGroup[] = [
  { name: 'flames', first: true, urls: () => [`${PATH}flame-earned.webp`, `${PATH}flame-unearned.webp`] },
  { name: 'puffs', first: true, urls: () => [`${PATH}puff-full.webp`, `${PATH}puff-spent.webp`] },
  { name: 'claws', first: true, urls: (dark) => CLAW_VARIANTS.map((v) => clawUrl(v, dark)) },
  { name: 'texture', first: true, urls: () => [`${PATH}tile-texture.webp`] },
  { name: 'flicker', urls: () => [`${PATH}flame-flicker.webp`] },
  // Page decorations: the ground (a picture for each theme) and the corner leaf on Home and Levels.
  { name: 'ground', first: true, urls: (dark) => [`${DECOR}ground-${dark ? 'dark' : 'light'}.webp`] },
  { name: 'leaf', first: true, urls: () => [`${DECOR}leaf-corner.webp`] },
];

/** Starts loading the marks and keeps `data-pics` on the page up to date. Returns a function that stops watching. */
export function watchPictures(host?: ArtHost, later: (run: () => void) => void = whenIdle): () => void {
  return watchGroups('pics', GROUPS, host, later);
}
