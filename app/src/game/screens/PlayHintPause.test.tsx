import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { levelPuzzle } from '../../core/levels';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { setGameAudio } from '../services';
import { createGameStore } from '../store/store';
import type { GameStore } from '../store/types';
import { PlayScreen } from './Play';

// Golden level 1 (4x4): solution [2, 0, 3, 1].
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

// The tutorial teaches the orange ring as "double-tap here to place". A hint about squares to rule out wears the dashed
// red claws instead, so nobody double-taps a square that cannot hold a dragon.
describe('the squares a hint points at', () => {
  const show = async (hint: object): Promise<void> => {
    const store = await mount(30);
    await act(() => void (store.hint.value = { textKey: 'hint.fallback', ...hint } as never));
  };
  const ringed = () => host.querySelectorAll('.tile.hinted').length;
  const clawed = () => host.querySelectorAll('.tile.hinted.hint-scratch').length;
  it('squares to rule out are drawn as scratches', async () => {
    await show({ kind: 'step', placement: false, cells: [0, 1] });
    expect([ringed(), clawed()]).toEqual([2, 2]);
  });
  it('a square to place a dragon on, and a scratch to clear, keep the ring', async () => {
    await show({ kind: 'step', placement: true, cells: [2] });
    expect([ringed(), clawed()]).toEqual([1, 0]);
    render(null, host);
    host.remove();
    await show({ kind: 'fixMark', cells: [2] });
    expect([ringed(), clawed()]).toEqual([1, 0]);
  });
});
describe('a hint while the game is paused', () => {
  it('is hidden under the pause cover, not dismissed: it comes back on resume and costs nothing more', async () => {
    const store = await mount(30);
    store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(30), level: 30 });
    await act(() => (button('Hint') as HTMLElement).click());
    expect(host.querySelector('.hint-panel')).not.toBeNull();
    const left = button('Hint')?.querySelector('.badge')?.textContent;
    await act(() => (button('Pause') as HTMLElement).click());
    expect(host.querySelector('.pause-cover')).not.toBeNull();
    expect(host.querySelector('.hint-panel'), 'no hint over the covered board').toBeNull();
    expect(host.querySelector('.screen-play')?.hasAttribute('data-hinted')).toBe(false);
    expect(store.hint.value, 'the hint is kept').not.toBeNull();
    await act(() => (host.querySelector('.pause-cover') as HTMLElement).click());
    expect(host.querySelector('.hint-panel')).not.toBeNull();
    expect(button('Hint')?.querySelector('.badge')?.textContent).toBe(left);
  });
});
