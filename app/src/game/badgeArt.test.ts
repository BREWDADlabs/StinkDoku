import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BADGES } from '../core/badges';
import { badgePicturesAreUnique, badgeSrc } from './badgeArt';

describe('badge pictures', () => {
  it('each of the twelve badges has its own picture, and the file is shipped', () => {
    expect(badgePicturesAreUnique()).toBe(true);
    for (const b of BADGES) expect(existsSync(`app/static/${badgeSrc(b.id)}`), b.id).toBe(true);
  });
  it('an unknown badge falls back to the first picture', () => {
    expect(badgeSrc('nope')).toBe('art/ui/decor/badge-01.webp');
  });
});
