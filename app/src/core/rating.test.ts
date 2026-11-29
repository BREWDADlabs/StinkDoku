import { describe, it, expect } from 'vitest';
import { flameCount, flamesLabel, flameHeadline, flameEmoji, PERFECT_HEADLINE } from './rating';

describe('flame ratings', () => {
  it('announces "N of 3 flames" and clamps to 0..3', () => {
    expect(flamesLabel(3)).toBe('3 of 3 flames');
    expect(flamesLabel(2)).toBe('2 of 3 flames');
    expect(flamesLabel(1)).toBe('1 of 3 flames');
    expect(flameCount(7)).toBe(3);
    expect(flameCount(-2)).toBe(0);
    expect(flameCount('x')).toBe(0);
  });
  it('perfect result says "You’re on fire!", others keep "All tucked in!"', () => {
    expect(PERFECT_HEADLINE).toBe('You’re on fire!');
    expect(flameHeadline(3)).toBe('You’re on fire!');
    expect(flameHeadline(2)).toBe('All tucked in!');
    expect(flameHeadline(1)).toBe('All tucked in!');
  });
  it('share text uses one flame per earned flame (at least one)', () => {
    expect(flameEmoji(3)).toBe('🔥🔥🔥');
    expect(flameEmoji(1)).toBe('🔥');
  });
});
