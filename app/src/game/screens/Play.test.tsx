import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../brand/strings/en';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { levelPuzzle } from '../../core/levels';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { setGameAudio } from '../services';
import { createGameStore } from '../store/store';
import type { GameStore } from '../store/types';
import { PlayScreen, titleOf } from './Play';
import { practicePuzzle } from '../../core/practice';

// Golden level 1 (4x4): solution [2, 0, 3, 1].
const PUZZLE: Puzzle = { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] };
const WRONG = (row: number): number => row * 4 + (((PUZZLE.solution[row] ?? 0) + 1) % 4);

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
  vi.useRealTimers();
});

async function mount(level = 20, save: SaveV2 = defaultSave()): Promise<GameStore> {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => ({ ...defaultExtras(), lessons: ['single', 'line', 'reach', 'set'] }), writeExtras: () => true },
  });
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
  return store;
}

const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const lose = async (store: GameStore): Promise<void> => {
  await act(() => {
    for (let row = 0; row < 3; row++) store.longPress(WRONG(row));
  });
};

describe('the HUD', () => {
  it('shows the level, puff power as a labelled image, and the time', async () => {
    await mount(12);
    expect(host.querySelector('.hud-title')?.textContent).toBe('Level 2'); // stored level 12
    expect(host.querySelector('[role=img][aria-label="3 puffs of puff power remain"]')).not.toBeNull();
    expect(host.textContent).toContain('PUFF POWER');
    expect(host.querySelector('.time')?.textContent).toBe('0:00');
    expect(host.innerHTML).not.toContain('♥');
  });

  it('the clock counts up and the puffs drop after a wrong dragon', async () => {
    const store = await mount();
    await act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(host.querySelector('.time')?.textContent).toBe('0:02');
    await act(() => store.longPress(WRONG(0)));
    expect(host.querySelector('[role=img][aria-label="2 puffs of puff power remain"]')).not.toBeNull();
  });
});

describe('the way back', () => {
  it('the Home button pauses the game where it is and goes back to Home', async () => {
    const store = await mount(12);
    await act(() => button('')?.click());
    expect(host.querySelector('[aria-label="Home"]')).not.toBeNull();
    await act(() => (host.querySelector('[aria-label="Home"]') as HTMLButtonElement).click());
    expect(store.paused.value).toBe(true);
  });
});

describe('the tools', () => {
  it('Undo and Redo are off until there is something to undo or redo', async () => {
    const store = await mount();
    expect(button('Undo')?.disabled).toBe(true);
    expect(button('Redo')?.disabled).toBe(true);
    await act(() => store.tap(5));
    expect(button('Undo')?.disabled).toBe(false);
    await act(() => (button('Undo') as HTMLElement).click());
    expect(button('Redo')?.disabled).toBe(false);
  });

  it('Hint shows how many are left and turns off at zero', async () => {
    const store = await mount();
    expect(button('Hint')?.querySelector('.badge')?.textContent).toBe('3');
    for (let i = 0; i < 3; i++) {
      await act(() => (button('Hint') as HTMLElement).click());
      await act(() => (button('Got it') as HTMLElement).click());
    }
    expect(store.play.value?.hintsUsed).toBe(3);
    expect(button('Hint')?.disabled).toBe(true);
  });

  it('Pause covers the board and stops the clock; tapping the cover resumes', async () => {
    const store = await mount();
    await act(() => (button('Pause') as HTMLElement).click());
    expect(store.paused.value).toBe(true);
    const cover = host.querySelector('.pause-cover') as HTMLElement;
    expect(cover.getAttribute('aria-label')).toBe('Paused. Tap to resume.');
    expect(host.querySelector('.board-wrap')?.hasAttribute('inert')).toBe(true);
    expect(host.querySelector('.time.paused')).not.toBeNull();
    await act(() => cover.click());
    expect(store.paused.value).toBe(false);
    expect(host.querySelector('.pause-cover')).toBeNull();
  });

  it('Restart on an untouched board starts over at once; on a started board it asks first', async () => {
    const store = await mount();
    await act(() => (button('Restart') as HTMLElement).click());
    expect(host.querySelector('[role=dialog]')).toBeNull();
    await act(() => store.tap(5));
    await act(() => (button('Restart') as HTMLElement).click());
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('Start over?');
    await act(() => (button('Cancel') as HTMLElement).click());
    expect(store.play.value?.marks[5]).toBe(1);
    await act(() => (button('Restart') as HTMLElement).click());
    await act(() => ((host.querySelector('[role=dialog]') as HTMLElement).querySelector('.btn-primary') as HTMLElement).click());
    expect(store.play.value?.marks[5]).toBe(0);
  });
});

describe('the hint on screen', () => {
  it('Hint lights the board and shows the sentence; Got it hides it; the count drops once', async () => {
    const store = await mount(30);
    store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(30), level: 30 });
    await act(() => (button('Hint') as HTMLElement).click());
    expect(host.querySelector('.hint-panel')).not.toBeNull();
    expect(host.querySelector('.hint-text')?.textContent?.length).toBeGreaterThan(10);
    expect(host.querySelectorAll('.hint-soft').length + host.querySelectorAll('.hinted').length).toBeGreaterThan(0);
    expect(button('Hint')?.querySelector('.badge')?.textContent).toBe('2');
    await act(() => (button('Got it') as HTMLElement).click());
    expect(host.querySelector('.hint-panel')).toBeNull();
    expect(host.querySelectorAll('.hint-soft')).toHaveLength(0);
  });

  it('H on the keyboard asks for a hint', async () => {
    const store = await mount(30);
    store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(30), level: 30 });
    await act(() => {
      host.querySelector('[role=grid]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('.hint-panel')).not.toBeNull();
  });
});

describe('the out-of-puff sheet', () => {
  it('says Out of puff and offers Second wind and Try again; Skip is not offered yet', async () => {
    const store = await mount(20);
    await lose(store);
    const sheet = host.querySelector('[role=dialog]') as HTMLElement;
    expect(sheet.textContent).toContain(en['lose.title']);
    expect(sheet.textContent).toContain('Keep going with 1 puff (worth 1 flame)');
    expect(sheet.textContent).toContain('Try again');
    expect(sheet.textContent).not.toContain('Skip this level');
  });

  it('Second wind carries on with one puff and is not offered a second time', async () => {
    const store = await mount(20);
    await lose(store);
    await act(() => (button('Keep going') as HTMLElement).click());
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(store.play.value?.puffs).toBe(1);
    await act(() => store.longPress(WRONG(3)));
    expect(button('Keep going')).toBeUndefined();
  });

  it('Skip appears after two losses and starts the next level', async () => {
    const store = await mount(20);
    await lose(store);
    await act(() => (button('Try again') as HTMLElement).click());
    await lose(store);
    expect(button('Skip this level')).toBeDefined();
    await act(() => (button('Skip this level') as HTMLElement).click());
    expect(store.level.value).toBe(21);
    expect(store.save.value.unlocked).toBe(21);
  });

  it('a tutorial level cannot be lost: wrong dragons cost no puff and the sheet never opens', async () => {
    const store = await mount(3);
    await lose(store);
    expect(store.play.value?.puffs).toBe(3);
    expect(button('Try again')).toBeUndefined();
  });

  it('player-facing copy says puff power', () => {
    expect(en['lose.secondWind']).toBe('Keep going with 1 puff (worth 1 flame)');
    expect(en['game.puff']).toBe('PUFF POWER');
    expect(JSON.stringify(en)).not.toMatch(/hearts/i);
  });
});

describe('the title over the board', () => {
  it('a practice game (mode daily) is titled Practice', () => {
    const store = createGameStore({
      persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    });
    store.startPlay({ mode: 'daily', puzzle: practicePuzzle(), date: '2026-11-17' });
    expect(titleOf(store)).toBe('Practice');
    store.dispose();
  });
});
