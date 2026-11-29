import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { isMilestoneLevel } from '../../core/milestones';
import type { Puzzle } from '../../core/puzzle';
import { createPuzzleSource } from '../../platform/gen';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { setPuzzleSource } from '../levelFlow';
import { createNav } from '../nav';
import { setGameAudio } from '../services';
import { createGameStore } from '../store/store';
import type { GameStore } from '../store/types';
import { PlayScreen } from './Play';

const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };

let host: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setGameAudio({ play: () => false, setEnabled: () => undefined, setVolume: () => undefined, unlock: () => undefined, loadManifest: async () => false, startMusic: async () => false, stopMusic: () => undefined, isEnabled: () => true, setMusicEnabled: () => undefined, setMusicVolume: () => undefined, isMusicEnabled: () => true, musicOutput: () => null });
  setPuzzleSource(createPuzzleSource({ makeWorker: () => null }));
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setGameAudio(null);
  setPuzzleSource(null);
  vi.useRealTimers();
});

async function mount(level: number, save: SaveV2 = defaultSave()): Promise<GameStore> {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => ({ ...defaultExtras(), lessons: ['single', 'line', 'reach', 'set'] }), writeExtras: () => true },
  });
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
  return store;
}

const skip = (): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>('.hud-skip');

describe('the tutorial is the first ten stored levels and can be skipped', () => {
  it('a tutorial level is named Tutorial N and offers Skip the tutorial', async () => {
    await mount(4);
    expect(host.querySelector('.hud-title')?.textContent).toBe('Tutorial 4');
    expect(skip()?.textContent).toBe('Skip the tutorial');
  });

  it('Skip the tutorial opens Level 1 (stored 11) without marking the skipped levels done', async () => {
    const save = defaultSave();
    save.unlocked = 4;
    const store = await mount(4, save);
    await act(async () => {
      skip()?.click();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(store.save.value.unlocked).toBe(11);
    expect(store.level.value).toBe(11);
    expect(Object.keys(store.save.value.levels)).toEqual([]);
    expect(host.querySelector('.hud-title')?.textContent).toBe('Level 1');
    expect(skip()).toBeNull();
  });

  it('a tutorial level replayed by a player who is already past the tutorial has no skip', async () => {
    const save = defaultSave();
    save.unlocked = 11;
    await mount(2, save);
    expect(host.querySelector('.hud-title')?.textContent).toBe('Tutorial 2');
    expect(skip()).toBeNull();
  });

  it('a level past the tutorial has no skip, and skipping never lowers a player who is further on', async () => {
    const save = defaultSave();
    save.unlocked = 31;
    const store = await mount(31, save);
    expect(host.querySelector('.hud-title')?.textContent).toBe('Level 21');
    expect(skip()).toBeNull();
    expect(store.skipTutorial()).toBe(11);
    expect(store.save.value.unlocked).toBe(31);
  });

  it('the ceremony levels follow the names: the first level, the end of the tutorial, each size, every 25th level', () => {
    const upTo170 = Array.from({ length: 170 }, (_, i) => i + 1).filter(isMilestoneLevel);
    expect(upTo170).toEqual([1, 10, 25, 35, 60, 85, 105, 110, 135, 160]);
  });
});

describe('the tutorial can be left from every screen it shows', () => {
  const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

  it('a lesson shown inside the tutorial offers Skip the tutorial, which opens Level 1', async () => {
    const store = createGameStore({
      persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    });
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 4 });
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
    expect(host.querySelector('[data-screen="lesson"]')).not.toBeNull();
    await act(async () => {
      button('Skip the tutorial')?.click();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(store.level.value).toBe(11);
    expect(host.querySelector('[data-screen="lesson"]')).toBeNull();
  });
});
