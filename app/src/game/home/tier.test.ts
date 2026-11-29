import { describe, expect, it } from 'vitest';
import { tierFor } from './tier';

describe('Home hero tier', () => {
  it('Reduce motion is always the still', () => {
    expect([tierFor(8, true), tierFor(null, true)]).toEqual(['still', 'still']);
  });
  it('memory decides: under 3 GB still, 3 GB or unknown baseline, 4 GB and up rich', () => {
    expect([1, 2, 3, 4, 8].map((gb) => tierFor(gb, false))).toEqual(['still', 'still', 'baseline', 'rich', 'rich']);
    expect([tierFor(null, false), tierFor(NaN, false), tierFor(0, false)]).toEqual(['baseline', 'baseline', 'baseline']);
  });
});
