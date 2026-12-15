import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Puzzle } from '../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { createFeedback } from './feedback';
import { createGameStore } from './store/store';

// A win with no mistake on the board: the dragon in the win bubble laughs. Any wrong dragon on the way, and it does not.
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const WIN_CELLS = [2, 4, 11, 13]; // row * 4 + solution[row]
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 14 });
  const fb = createFeedback({ store, audio: { play: vi.fn(() => true), setEnabled: vi.fn(), setVolume: vi.fn() } as never, haptic: () => Promise.resolve(), reducedMotion: () => false });
  return { store, fb };
}

describe('the win line', () => {
  it('has the dragon laugh when the board was won without a mistake', () => {
    const { store, fb } = setup();
    for (const cell of WIN_CELLS) store.longPress(cell);
    expect(store.play.value?.done).toBe(true);
    expect(fb.voice.value).toMatchObject({ kind: 'win', clip: 'laugh' });
  });
  it('does not laugh when a wrong dragon was placed on the way', () => {
    const { store, fb } = setup();
    store.longPress(0); // wrong
    expect(store.play.value?.wrongs).toBe(1);
    for (const cell of WIN_CELLS) store.longPress(cell);
    expect(store.play.value?.done).toBe(true);
    expect(fb.voice.value).toMatchObject({ kind: 'win' });
    expect(fb.voice.value?.clip).toBeUndefined();
  });
});
