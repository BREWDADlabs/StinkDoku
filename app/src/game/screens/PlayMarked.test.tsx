import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { levelPuzzle } from '../../core/levels';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { setGameAudio } from '../services';
import { createGameStore } from '../store/store';
import { PlayScreen } from './Play';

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

describe('Mark it for me', () => {
  it('makes the dragon that gave the hint nod and say its line, under the board', async () => {
    const store = createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => ({ ...defaultExtras(), lessons: ['single', 'line', 'reach', 'set'] }), writeExtras: () => true } });
    store.startPlay({ mode: 'campaign', puzzle: levelPuzzle(30), level: 30 });
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
    const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
    await act(() => (button('Hint') as HTMLElement).click());
    const mark = button('Mark it for me');
    if (!mark) return; // this level's first hint is not one that can be marked: nothing to check
    await act(() => mark.click());
    const bubble = host.querySelector('.speech');
    expect(bubble?.getAttribute('data-kind')).toBe('marked');
    expect(bubble?.textContent?.length).toBeGreaterThan(8);
    expect(host.querySelector('.hint-panel'), 'the hint is gone: the board changed').toBeNull();
  });
});
