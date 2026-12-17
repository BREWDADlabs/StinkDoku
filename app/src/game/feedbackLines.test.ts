import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lineFor } from '../brand/voiceLines';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { createFeedback } from './feedback';
import { createGameStore } from './store/store';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a dragon speaking again at the same moment', () => {
  it('says their next line, not the same one', () => {
    const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
    const fb = createFeedback({ store, audio: { play: vi.fn(() => true), setEnabled: vi.fn(), setVolume: vi.fn() } as never, haptic: () => Promise.resolve(), reducedMotion: () => false });
    const heard: string[] = [];
    for (let i = 0; i < 4; i++) {
      store.events.value = { seq: store.events.peek().seq + 1, items: [{ type: 'yawn' }] };
      heard.push(fb.voice.value?.text ?? '');
      vi.advanceTimersByTime(3000);
    }
    expect(heard).toEqual([0, 1, 2, 0].map((n) => lineFor(0, 'yawn', n)));
  });
});
