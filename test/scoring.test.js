import { describe, it, expect } from 'vitest';
import { HINT_PENALTY_MS, MISTAKE_PENALTY_MS, penaltyMs, adjustedMs } from '../src/shared/scoring.js';

describe('daily race scoring', () => {
  it('uses 10 s per hint and 5 s per mistake', () => {
    expect(HINT_PENALTY_MS).toBe(10_000);
    expect(MISTAKE_PENALTY_MS).toBe(5_000);
    expect(penaltyMs(0, 0)).toBe(0);
    expect(penaltyMs(2, 1)).toBe(25_000);
    expect(adjustedMs(60_000, 3, 2)).toBe(100_000);
  });
  it('ignores junk counts', () => {
    expect(penaltyMs(-3, NaN)).toBe(0);
    expect(penaltyMs('2', undefined)).toBe(20_000);
    expect(adjustedMs(undefined, 1, 0)).toBe(10_000);
  });
});
