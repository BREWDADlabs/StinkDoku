import { describe, expect, it } from 'vitest';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { restorePlay } from './progress';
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

describe('moving the Relaxed play switch while a board is open', () => {
  const WRONG = 1;
  const flip = (store: ReturnType<typeof make>, relaxed: boolean): void => store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, relaxed } }));
  const puffs = (store: ReturnType<typeof make>): number | undefined => store.play.value?.puffs;

  it.each(['campaign', 'daily'] as const)('switched on in a %s board, the next mistake costs nothing', (mode) => {
    const store = make(false);
    store.startPlay({ mode, puzzle: PUZZLE, level: 12, date: '2026-11-17' });
    store.longPress(WRONG);
    expect(puffs(store)).toBe(2);
    flip(store, true);
    store.longPress(WRONG);
    expect(puffs(store)).toBe(2);
    expect(store.play.value?.relaxed).toBe(true);
    store.dispose();
  });
  it('switched on and off again with no mistake let off, the board is an ordinary one again', () => {
    const store = make(false);
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 12 });
    store.longPress(WRONG);
    flip(store, true);
    flip(store, false);
    store.longPress(WRONG);
    expect(puffs(store)).toBe(1);
    expect(store.play.value?.relaxed).toBe(false);
    store.dispose();
  });
  it('switched off after a mistake was let off, the try stays relaxed, also after closing the app', () => {
    const store = make(true);
    store.startPlay({ mode: 'daily', puzzle: PUZZLE, date: '2026-11-17' });
    store.longPress(WRONG);
    flip(store, false);
    expect(store.play.value?.relaxed).toBe(true);
    store.flush();
    expect(restorePlay(PUZZLE, store.save.value.daily['2026-11-17'])).toMatchObject({ relaxed: true, wrongs: 1, puffs: 3 });
    store.dispose();
  });
  it('never touches a race or a match', () => {
    const store = make(false);
    for (const mode of ['race', 'h2h'] as const) {
      store.startPlay({ mode, puzzle: PUZZLE, date: '2026-11-17' });
      flip(store, true);
      expect(store.play.value?.relaxed).toBeFalsy();
      flip(store, false);
    }
    store.dispose();
  });
  it('another preference leaves the board alone', () => {
    const store = make(false);
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 12 });
    const play = store.play.value;
    store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, leftHanded: true } }));
    expect(store.play.value).toBe(play);
    store.dispose();
  });
});
