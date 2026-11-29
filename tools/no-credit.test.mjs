import { describe, expect, it } from 'vitest';
import { creditWords, findCredit, scanRepo } from './no-credit.mjs';

// The game names nobody but its maker. The words of the old credit live only in tools/no-credit.mjs, encoded, so no
// public file spells them; these tests build the samples from that same list.
describe('no third-party credit', () => {
  const [site, school] = creditWords();

  it('finds the old credit in any case, inside other text', () => {
    expect(findCredit(`<p>Made with ${site.toUpperCase()}.com</p>`)).toBe(true);
    expect(findCredit(`thanks to ${school}`)).toBe(true);
  });

  it('passes text that only shares letters with it', () => {
    expect(findCredit('Made by BREWDad Labs.')).toBe(false);
    expect(findCredit(site.slice(0, 3) + '1dMt2kQ')).toBe(false); // a lockfile hash can contain the first letters
  });

  it('strict (the public pages) also refuses either word of the name on its own', () => {
    const [first, second] = creditWords({ strict: true });
    expect(findCredit(`a ${first.toUpperCase()} b`, { strict: true })).toBe(true);
    expect(findCredit(`our ${second} days`, { strict: true })).toBe(true);
    expect(findCredit(`our ${second} days`)).toBe(false);
    expect(findCredit('Made by BREWDad Labs.', { strict: true })).toBe(false);
  });

  it('the repository is clean', () => {
    expect(scanRepo()).toEqual([]);
  });
});
