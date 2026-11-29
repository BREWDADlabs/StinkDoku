import { describe, it, expect } from 'vitest';
import { PAR_SECONDS, parSeconds, underPar } from './par';

describe('par time', () => {
  it('grows with board size', () => {
    const sizes = Object.keys(PAR_SECONDS).map(Number).sort((a, b) => a - b);
    for (let i = 1; i < sizes.length; i++) {
      expect(parSeconds(sizes[i] as number) as number).toBeGreaterThan(parSeconds(sizes[i - 1] as number) as number);
    }
  });
  it('has no par for unknown sizes', () => {
    expect(parSeconds(3)).toBeNull();
    expect(underPar(1, 3)).toBe(false);
  });
  it('is under par at or below the target', () => {
    expect(underPar(40, 5)).toBe(true);
    expect(underPar(41, 5)).toBe(false);
  });
});
