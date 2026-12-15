import { describe, expect, it } from 'vitest';
import { buildPrecache } from '../../../tools/sw-precache.mjs';

// The dozing dragon is shown only when the phone is offline, which is too late to fetch it, so it is precached at install.
// The padlock page shows in the Scrapbook, which works offline too.
describe('the pictures that show offline are precached', () => {
  it('has the offline picture and the padlock page, and still not the other illustrations', () => {
    const list = buildPrecache(['art/ui/offline.webp', 'art/ui/scrapbook-locked.webp', 'art/ui/waiting.webp', 'art/ui/loss.webp', 'assets/index.js']);
    expect(list).toContain('./art/ui/offline.webp');
    expect(list).toContain('./art/ui/scrapbook-locked.webp');
    expect(list).not.toContain('./art/ui/waiting.webp');
    expect(list).not.toContain('./art/ui/loss.webp');
  });
});
