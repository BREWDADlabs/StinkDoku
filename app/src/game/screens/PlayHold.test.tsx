// The "Welcome back" cover on the play screen. A restored game waits behind it (clock stopped, no input);
// one tap takes it away and the game is exactly as it was parked, paused or running.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { en } from '../../brand/strings/en';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { GameCtx } from '../context';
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
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setGameAudio(null);
  vi.useRealTimers();
});

/** A game with a claw, an undo step and a hint on screen, parked and adopted again (as a restore does), then drawn. */
async function restored(o: { paused: boolean }): Promise<GameStore> {
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => ({ ...defaultExtras(), lessons: ['single', 'line', 'reach', 'set'] }), writeExtras: () => true },
  });
  store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 12 });
  store.tap(5);
  store.showHint();
  vi.advanceTimersByTime(3000);
  if (o.paused) store.pause();
  const snap = store.capture();
  store.startPlay({ mode: 'h2h', puzzle: PUZZLE });
  store.adopt(snap);
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
  return store;
}

const cover = (): HTMLButtonElement | null => host.querySelector('button.hold-cover');
const tool = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll<HTMLButtonElement>('.tool')].find((b) => b.textContent?.includes(label));

describe('the Welcome back cover', () => {
  it('covers the board, stops the clock and blocks the board and the tools', async () => {
    const store = await restored({ paused: false });
    expect(cover()?.textContent).toBe(en['park.welcomeBack']);
    expect(cover()?.textContent).toBe('Welcome back, tap to carry on');
    expect(host.querySelector('.pause-cover:not(.hold-cover)')).toBeNull();
    expect(host.querySelector('.board-wrap')?.hasAttribute('inert')).toBe(true);
    expect(host.querySelector('.toolbar')?.hasAttribute('inert')).toBe(true);
    expect(host.querySelector('.hint-panel')).toBeNull();
    const play = store.play.peek();
    await act(() => {
      tool('Undo')?.click();
      tool('Pause')?.click();
      tool('Restart')?.click();
      vi.advanceTimersByTime(4000);
    });
    expect(store.play.peek()).toBe(play);
    expect(store.paused.peek()).toBe(false);
    expect(host.querySelector('.time')?.textContent).toBe('0:03');
  });

  it('one tap: the cover goes, the hint is back on screen, and the clock runs', async () => {
    const store = await restored({ paused: false });
    await act(() => cover()?.click());
    expect(cover()).toBeNull();
    expect(store.held.value).toBe(false);
    expect(store.paused.value).toBe(false);
    expect(host.querySelector('.board-wrap')?.hasAttribute('inert')).toBe(false);
    expect(host.querySelector('.toolbar')?.hasAttribute('inert')).toBe(false);
    expect(host.querySelector('.hint-panel')).not.toBeNull();
    expect(tool('Undo')?.disabled).toBe(false);
    await act(() => void vi.advanceTimersByTime(2000));
    expect(host.querySelector('.time')?.textContent).toBe('0:05');
  });

});

describe('after the tap on the cover', () => {
  it('a game that was paused is still paused after the tap', async () => {
    const store = await restored({ paused: true });
    expect(cover()).not.toBeNull();
    await act(() => cover()?.click());
    expect(cover()).toBeNull();
    expect(store.paused.value).toBe(true);
    const paused = host.querySelector('.pause-cover');
    expect(paused?.textContent).toBe(en['game.paused']);
    await act(() => void vi.advanceTimersByTime(2000));
    expect(host.querySelector('.time')?.textContent).toBe('0:03');
  });

  it('a lost game shows the cover first and the "Out of puff" sheet after the tap', async () => {
    const store = await restored({ paused: false });
    await act(() => cover()?.click());
    await act(() => {
      for (let row = 0; row < 3; row++) store.longPress(row * 4 + (((PUZZLE.solution[row] ?? 0) + 1) % 4));
    });
    expect(store.play.value?.lost).toBe(true);
    await act(() => store.adopt(store.capture()));
    expect(cover()).not.toBeNull();
    expect(host.textContent).not.toContain(en['lose.title']);
    await act(() => cover()?.click());
    expect(host.textContent).toContain(en['lose.title']);
  });
});
