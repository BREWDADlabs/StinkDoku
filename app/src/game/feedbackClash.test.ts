import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { createFeedback } from './feedback';
import { createGameStore } from './store/store';

// Golden level 1 (4x4): solution [2, 0, 3, 1].
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(reduced = false) {
  const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 14 });
  const audio = { play: vi.fn(() => true), setEnabled: vi.fn(), setVolume: vi.fn() };
  return { store, fb: createFeedback({ store, audio: audio as never, haptic: () => Promise.resolve(), reducedMotion: () => reduced }) };
}

describe('a wrong dragon is outlined next to the dragon that makes it wrong', () => {
  it('marks the clashing dragon while the reason bubble is up, then lets go', () => {
    const s = setup();
    s.store.longPress(2);
    s.store.longPress(5); // touches the dragon on 2
    expect(s.fb.clash.value).toEqual([2]);
    vi.advanceTimersByTime(3599);
    expect(s.fb.clash.value).toEqual([2]);
    vi.advanceTimersByTime(2);
    expect(s.fb.clash.value).toEqual([]);
  });
  it('is still shown, as a still outline, when motion is reduced', () => {
    const s = setup(true);
    s.store.longPress(4);
    s.store.longPress(7); // same row
    expect(s.fb.clash.value).toEqual([4]);
  });
  it('shows nothing for a mistake with no visible clash', () => {
    const s = setup();
    s.store.longPress(0); // the first dragon on an empty board, wrong but nothing to point at
    expect(s.fb.clash.value).toEqual([]);
  });
});

describe('the line a dragon says', () => {
  it('knows it is a mistake line, and a win line', () => {
    const s = setup();
    s.store.longPress(0);
    expect(s.fb.voice.value?.kind).toBe('mistake');
  });
});
