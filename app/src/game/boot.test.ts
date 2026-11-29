import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { applyLaunch } from './boot';
import { createNav } from './nav';
import { createGameStore } from './store/store';

afterEach(() => vi.unstubAllGlobals());

function make(save = defaultSave()) {
  const store = createGameStore({
    persistence: {
      loadSave: () => save,
      writeSave: () => true,
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: defaultExtras,
      writeExtras: () => true,
    },
  });
  return { store, nav: createNav({ minimize: () => undefined }) };
}

describe('applying the launch decision', () => {
  it('home leaves the app on Home with no game', async () => {
    const { store, nav } = make();
    await applyLaunch({ kind: 'home' }, store, nav);
    expect(nav.current.value).toBe('home');
    expect(store.play.value).toBeNull();
  });

  it('an unfinished game still opens on Home, with nothing started', async () => {
    const save = defaultSave();
    const marks = Array(25).fill(0);
    marks[3] = 1;
    save.levels['4'] = { puzzle: { n: 5, regions: Array(25).fill(0), solution: [0, 2, 4, 1, 3] }, marks, hearts: 2, hintsUsed: 0, elapsed: 20, done: false };
    const { store, nav } = make(save);
    await applyLaunch({ kind: 'resume', mode: 'campaign', level: 4 }, store, nav);
    expect(nav.current.value).toBe('home');
    expect(store.play.value).toBeNull();
  });

  it('a first run starts level 1 and marks the walkthrough as offered', async () => {
    const store = make().store;
    const nav = createNav({ minimize: () => undefined });
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => map.set(k, v), removeItem: (k: string) => map.delete(k) });
    await applyLaunch({ kind: 'firstRun' }, store, nav);
    expect(store.level.value).toBe(1);
    expect(nav.current.value).toBe('play');
    expect(map.get('stinky-seen-how')).toBe('1');
  });
});
