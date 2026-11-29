import { describe, expect, it } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from './store';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };

function make(relaxed: boolean) {
  const extras = { ...defaultExtras(), prefs: { ...defaultExtras().prefs, relaxed } };
  return createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => extras, writeExtras: () => true },
  });
}

describe('relaxed play in the store', () => {
  it('marks campaign and daily games relaxed, and a restart keeps it', () => {
    const store = make(true);
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 1 });
    expect(store.play.value?.relaxed).toBe(true);
    store.restart();
    expect(store.play.value?.relaxed).toBe(true);
    store.startPlay({ mode: 'daily', puzzle: PUZZLE, date: '2026-11-17' });
    expect(store.play.value?.relaxed).toBe(true);
    store.dispose();
  });
  it('never marks a race game relaxed, and a normal game is not', () => {
    const store = make(true);
    store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-17' });
    expect(store.play.value?.relaxed).toBeUndefined();
    const normal = make(false);
    normal.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 1 });
    expect(normal.play.value?.relaxed).toBeUndefined();
    store.dispose();
    normal.dispose();
  });
  it('a wrong dragon in a relaxed game keeps all three puffs', () => {
    const store = make(true);
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 1 });
    for (let i = 0; i < 5; i++) store.longPress(1);
    expect(store.play.value?.puffs).toBe(3);
    expect(store.play.value?.lost).toBe(false);
    store.dispose();
  });
});
