import { describe, expect, it } from 'vitest';
import * as old from '../../../src/shared/puzzle.js';
import { hashString, rng } from './rng';

describe('rng helpers equal the shared JavaScript copy (src/shared/puzzle.js)', () => {
  it('hashString matches for many inputs', () => {
    for (let i = 0; i < 500; i++) {
      const s = 'seed-' + i;
      expect(hashString(s)).toBe(old.hashString(s));
    }
  });

  it('rng sequences match for many seeds', () => {
    for (const seed of [0, 1, 42, 0xdeadbeef, hashString('x')]) {
      const a = rng(seed);
      const b = old.rng(seed);
      for (let k = 0; k < 100; k++) expect(a()).toBe(b());
    }
  });
});
