// The twelve painted badge pictures (art/ui/decor/badge-01 to 12) and which badge wears which. They show
// the earned look only; a locked badge is grayed in CSS (game/art.css).
import { BADGES } from '../core/badges';

/** Badge id -> picture number, by what the picture shows: egg, claw, wing, trophy cup, nest, feather, scroll, lantern, sun, puff, star, flame. */
const BADGE_PICTURE: Readonly<Record<string, number>> = {
  'first-level': 3,
  'levels-10': 5,
  'levels-50': 4,
  'levels-250': 8,
  'tier-5': 6,
  'tier-6': 10,
  'tier-7': 11,
  'tier-8': 9,
  'tier-9': 12,
  'daily-7': 2,
  'daily-30': 7,
  'flames-10-row': 1,
};

/** The picture for a badge (the first one when the id is not known, so a new badge never shows a hole). */
export function badgeSrc(id: string): string {
  const n = BADGE_PICTURE[id] ?? 1;
  return `art/ui/decor/badge-${String(n).padStart(2, '0')}.webp`;
}

/** Every badge has its own picture, and every picture is used once. */
export function badgePicturesAreUnique(): boolean {
  const used = BADGES.map((b) => BADGE_PICTURE[b.id]);
  return used.every((n) => typeof n === 'number') && new Set(used).size === BADGES.length;
}
