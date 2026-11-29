import { describe, expect, it } from 'vitest';
import { foundCount, placedCount, scrapbookSlots } from './scrapbook';

const library = [
  { id: 'a', name: 'A', alt: 'a' },
  { id: 'b', name: 'B', alt: 'b' },
  { id: 'c', name: 'C', alt: 'c' },
];

describe('scrapbook', () => {
  it('has one slot per picture, found ones with their first sighting', () => {
    const slots = scrapbookSlots(library, { b: { first: '2026-11-10', level: 7 }, zzz: { first: '2026-11-01', level: null } });
    expect(slots.map((s) => s.scene.id)).toEqual(['a', 'b', 'c']);
    expect(slots.map((s) => s.found?.level ?? null)).toEqual([null, 7, null]);
    expect(foundCount(slots)).toBe(1); // a found picture no longer in the library does not count
  });
  it('an empty library and an empty book', () => {
    expect(scrapbookSlots([], {})).toEqual([]);
    expect(foundCount(scrapbookSlots(library, {}))).toBe(0);
  });
  it('counts placements per dragon and tolerates bad data', () => {
    expect(placedCount([0, 5, 12], 2)).toBe(12);
    expect(placedCount([0, 5], 9)).toBe(0);
    expect(placedCount([Number.NaN, -3, 2.9], 0)).toBe(0);
    expect(placedCount([Number.NaN, -3, 2.9], 1)).toBe(0);
    expect(placedCount([Number.NaN, -3, 2.9], 2)).toBe(2);
  });
  it('adds a count saved under the old tenth index to the eighth area, where that dragon stands now', () => {
    const old = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect([0, 6, 7, 8].map((slot) => placedCount(old, slot))).toEqual([1, 7, 18, 9]);
    expect(placedCount([0, 0, 0, 0, 0, 0, 0, 8], 7)).toBe(8); // nothing saved under the old index
  });
});
