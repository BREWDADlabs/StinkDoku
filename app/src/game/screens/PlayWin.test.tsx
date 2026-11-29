import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { levelPuzzle } from '../../core/levels';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import type { SceneLibrary } from '../../platform/sceneLibrary';
import type { LibraryScene } from '../../platform/scenes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { setGameAudio, setSceneLibrary } from '../services';
import { createGameStore } from '../store/store';
import type { GameStore } from '../store/types';
import { PlayScreen } from './Play';

const scene: LibraryScene = { id: 'tiny-test', name: 'Tiny test', alt: 'A tiny dragon test picture', file: 'tiny-test.webp', w: 1024, h: 1024, source: 'bundled' };
const library = (picks: LibraryScene | null): SceneLibrary => ({
  loadBundled: async () => [],
  syncRemote: async () => [],
  prefetch: async () => 0,
  download: async () => false, isSaved: () => false,
  urlFor: async () => 'scenes/tiny-test.webp',
  pick: () => picks,
  markShown: () => undefined,
  available: () => [],
  missing: () => [],
  all: () => [],
  clearLocal: async () => undefined,
});

let host: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setGameAudio({ play: () => false, setEnabled: () => undefined, setVolume: () => undefined, unlock: () => undefined, loadManifest: async () => false, startMusic: async () => false, stopMusic: () => undefined, isEnabled: () => true, setMusicEnabled: () => undefined, setMusicVolume: () => undefined, isMusicEnabled: () => true, musicOutput: () => null });
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setGameAudio(null);
  setSceneLibrary(null);
  vi.useRealTimers();
});

async function mount(level: number): Promise<GameStore> {
  const save = defaultSave();
  save.unlocked = level;
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => ({ ...defaultExtras(), lessons: ['single', 'line', 'reach', 'set'] }), writeExtras: () => true },
  });
  store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(level), level });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
  return store;
}

const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;

async function solve(store: GameStore, level: number): Promise<void> {
  const p = levelPuzzle(level);
  await act(() => {
    for (let row = 0; row < p.n; row++) store.longPress(row * p.n + (p.solution[row] as number));
  });
}

describe('winning on screen', () => {
  it('a win turns the board into the picture straight away, with Skip and Continue under the board (never on a square)', async () => {
    setSceneLibrary(library(scene));
    const store = await mount(4);
    await solve(store, 4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    const bar = host.querySelector('.reveal-bar') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(host.querySelector('.board-frame')?.contains(bar)).toBe(false);
    expect(host.querySelector('.board-frame .reveal-layer')).not.toBeNull();
    expect(host.querySelector('[role=dialog]')).toBeNull(); // the results wait for the picture
    expect(host.querySelector('.win-frame')).toBeNull(); // no frame over the turning tiles
    await act(() => (button('Skip') as HTMLElement).click());
    // The picture is up: the wood frame is over it, inside the board frame, with the dragon this level number picks.
    expect(host.querySelector('.board-frame > .win-frame')?.getAttribute('data-dragon')).toBe('4');
    expect(host.querySelector('[role=dialog]')).toBeNull(); // still the picture step: the results come after it
    expect(button('Continue')).toBeDefined();
    expect(store.extras.value.scenes['tiny-test']).toMatchObject({ level: 4 });
  });

  it('when the picture closes the results open with flames, time and Next, and Next starts the next level', async () => {
    setSceneLibrary(library(scene));
    const store = await mount(4);
    await solve(store, 4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await act(() => (button('Skip') as HTMLElement).click());
    await act(() => (button('Continue') as HTMLElement).click());
    expect(host.querySelector('.reveal-layer')).toBeNull();
    const dialog = host.querySelector('[role=dialog]') as HTMLElement;
    expect(dialog.textContent).toContain('You’re on fire!');
    expect(dialog.textContent).toContain('Next level');
    expect(host.querySelector('.confetti')).not.toBeNull();
    await act(() => (button('Next level') as HTMLElement).click());
    expect(store.level.value).toBe(5);
    expect(store.win.value).toBeNull();
  });

  it('left alone, the picture closes by itself and the results follow', async () => {
    setSceneLibrary(library(scene));
    const store = await mount(4);
    await solve(store, 4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('Next level');
    expect(store.extras.value.scenes['tiny-test']).toMatchObject({ level: 4 });
  });
});

describe('milestones and the end of a tier', () => {
  it('the last level of a board size shows the end-of-tier card before the next level', async () => {
    setSceneLibrary(library(null));
    const save = defaultSave();
    save.unlocked = 25;
    for (let n = 1; n < 25; n++) save.levels[n] = { done: true, stars: 3, seconds: 60 };
    const store = createGameStore({
      persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => ({ ...defaultExtras(), lessons: ['single', 'line', 'reach', 'set'] }), writeExtras: () => true },
    });
    store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(25), level: 25 });
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
    await solve(store, 25);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    await act(() => (button('Next level') as HTMLElement).click());
    const card = host.querySelector('[role=dialog]') as HTMLElement;
    expect(card.textContent).toContain('5×5 levels complete!');
    expect(card.textContent).toContain('Next up: 6×6 levels, from level 16');
    expect(store.level.value).toBe(25);
    await act(() => (button('Play level 16') as HTMLElement).click());
    expect(store.level.value).toBe(26);
  });

  it('with no picture available the results come within half a second, and Next goes to the next level', async () => {
    setSceneLibrary(library(null));
    const store = await mount(4);
    await solve(store, 4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    await act(() => (button('Next level') as HTMLElement).click());
    expect(store.level.value).toBe(5);
  });

  it('a milestone level without the win clips loaded skips the ceremony, and still shows the picture and then the results', async () => {
    setSceneLibrary(library(scene));
    const store = await mount(1);
    await solve(store, 1);
    expect(store.win.value?.milestone).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(host.querySelector('.win-fx')).toBeNull();
    expect(host.querySelector('.reveal-bar')).not.toBeNull(); // the picture still plays, without the dragon
    await act(() => (button('Skip') as HTMLElement).click());
    await act(() => (button('Continue') as HTMLElement).click());
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('Next level');
  });
});

describe('a picture that is slow to load', () => {
  it('does not hold the win up: the results open without it after a short wait', async () => {
    setSceneLibrary({ ...library(scene), urlFor: () => new Promise<string>(() => undefined) });
    const store = await mount(4);
    await solve(store, 4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(host.querySelector('[role=dialog]')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('Next level');
    expect(host.querySelector('.reveal-layer')).toBeNull();
  });
});
