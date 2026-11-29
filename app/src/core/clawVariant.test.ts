import { describe, expect, it } from 'vitest';
import { clawVariant } from './clawVariant';

describe('clawVariant', () => {
  it('is stable: a square always gets the same drawing', () => {
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) expect(clawVariant(r, c)).toBe(clawVariant(r, c));
  });
  it('uses all three drawings on every board size', () => {
    for (let n = 5; n <= 10; n++) {
      const seen = new Set<string>();
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) seen.add(clawVariant(r, c));
      expect(seen.size, `${n}x${n}`).toBe(3);
    }
  });
  it('is not a pattern: neighbors often differ and often match', () => {
    let same = 0;
    for (let r = 0; r < 9; r++) for (let c = 0; c < 8; c++) if (clawVariant(r, c) === clawVariant(r, c + 1)) same++;
    expect(same).toBeGreaterThan(8);
    expect(same).toBeLessThan(40);
  });
});
