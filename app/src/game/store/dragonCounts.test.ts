// Saved per-dragon counts across the change from ten dragons to nine. The counts are kept by the colored
// area's palette index and are never rewritten: the pocket dragon, now on the eighth area, shows that area's count
// plus any count saved under the old tenth index.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DRAGONS, dragonSlot } from '../../brand/dragons';
import { VOICES } from '../../brand/voices';
import { levelPuzzle } from '../../core/levels';
import { MERGED_COUNTS, placedCount } from '../../core/scrapbook';
import { DRAGON_COUNT_ENTRIES, defaultExtras, defaultSave, defaultSettings, type Extras } from '../../platform/saveTypes';
import { createGameStore } from './store';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const LEVEL = 161; // the first 9 x 9 level: one dragon on each of the nine areas
/** A player from before the change: 40 on peach, 12 on the mint area (the serpent then), 5 on apricot, 3 under the old tenth index. */
const BEFORE = [40, 0, 0, 0, 0, 0, 0, 12, 5, 3];

function winNineByNine(extras: Extras): { counts: number[]; written: Extras[] } {
  const written: Extras[] = [];
  const store = createGameStore({
    persistence: {
      loadSave: () => ({ ...defaultSave(), unlocked: LEVEL }),
      writeSave: () => true,
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: () => structuredClone(extras),
      writeExtras: (e) => (written.push(structuredClone(e)), true),
    },
  });
  const p = levelPuzzle(LEVEL);
  expect(p.n).toBe(9);
  expect([...new Set(p.regions)].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  store.startPlay({ mode: 'campaign', puzzle: p, level: LEVEL });
  for (let row = 0; row < p.n; row++) store.longPress(row * p.n + (p.solution[row] as number));
  return { counts: store.extras.value.dragonCounts, written };
}

describe('per-dragon counts of a player from before the change to nine dragons', () => {
  it('the pocket dragon starts with the eighth area\'s count plus the old tenth entry; the others are untouched', () => {
    expect(MERGED_COUNTS).toEqual({ 7: [9] });
    expect(VOICES[7]?.name).toBe('Loretta');
    expect(DRAGONS.map((_, i) => placedCount(BEFORE, i))).toEqual([40, 0, 0, 0, 0, 0, 0, 15, 5]);
    expect(DRAGONS.reduce((sum, _, i) => sum + placedCount(BEFORE, i), 0)).toBe(BEFORE.reduce((a, b) => a + b, 0)); // nothing is lost
  });

  it('a win after the change adds to the same entries, keeps all ten and never moves the old tenth', () => {
    const { counts, written } = winNineByNine({ ...defaultExtras(), dragonCounts: [...BEFORE] });
    expect(counts).toEqual([41, 1, 1, 1, 1, 1, 1, 13, 6, 3]);
    expect(written.at(-1)?.dragonCounts).toEqual(counts);
    expect(placedCount(counts, 7)).toBe(16);
    expect(placedCount(counts, 8)).toBe(6);
  });

  it('no region of a board can be counted under the old tenth index any more', () => {
    for (let region = 0; region < 30; region++) expect(dragonSlot(region)).toBeLessThan(9);
  });

  it('a new player\'s counts have the shape every build has written (ten entries), and count the same way', () => {
    expect(DRAGON_COUNT_ENTRIES).toBe(10);
    expect(defaultExtras().dragonCounts).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(winNineByNine(defaultExtras()).counts).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
  });

  it('a shorter or damaged list still reads as counts', () => {
    expect(placedCount([1, 2], 7)).toBe(0);
    expect(placedCount([0, 0, 0, 0, 0, 0, 0, Number.NaN, 0, 4], 7)).toBe(4);
    expect(placedCount([0, 0, 0, 0, 0, 0, 0, 2, 0, -1], 7)).toBe(2);
    expect(placedCount(BEFORE, 9)).toBe(3); // the raw entry is still there to read
  });
});
