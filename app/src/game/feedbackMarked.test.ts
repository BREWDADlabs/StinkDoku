import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOICES } from '../brand/voices';
import type { Puzzle } from '../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { createFeedback } from './feedback';
import { createGameStore } from './store/store';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('marking a hint', () => {
  it('has the dragon that gave the hint nod and say a short line, for as long as any line', () => {
    const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 14 });
    const fb = createFeedback({ store, audio: { play: vi.fn(() => true), setEnabled: vi.fn(), setVolume: vi.fn() } as never, haptic: () => Promise.resolve(), reducedMotion: () => false });
    fb.marked(2);
    expect(fb.voice.value).toMatchObject({ slot: 2, text: VOICES[2]?.marked, clip: 'nod', kind: 'marked' });
    vi.advanceTimersByTime(2601);
    expect(fb.voice.value).toBeNull();
  });
});
