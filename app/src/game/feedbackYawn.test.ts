import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOICES } from '../brand/voices';
import type { Puzzle } from '../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { createFeedback } from './feedback';
import { createGameStore } from './store/store';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a yawn event', () => {
  it('has the dragon that was placed last yawn and say a sleepy line, then leaves', () => {
    const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 14 });
    const fb = createFeedback({ store, audio: { play: vi.fn(() => true), setEnabled: vi.fn(), setVolume: vi.fn() } as never, haptic: () => Promise.resolve(), reducedMotion: () => false });
    store.longPress(2); // the first dragon, in the area of dragon slot 0 (regions[2] is 0)
    vi.advanceTimersByTime(3000);
    store.events.value = { seq: store.events.peek().seq + 1, items: [{ type: 'yawn' }] };
    expect(fb.voice.value).toMatchObject({ clip: 'yawn', kind: 'yawn', text: VOICES[0]?.yawn });
    vi.advanceTimersByTime(2601);
    expect(fb.voice.value).toBeNull();
  });
});
