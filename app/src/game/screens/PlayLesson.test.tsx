import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { LESSONS } from '../../core/lessons';
import type { Puzzle } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type Extras } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { createGameStore } from '../store/store';
import { PlayScreen } from './Play';

// A board that needs only singles (the first lesson's board).
const SINGLES = LESSONS[0] as Puzzle;
let host: HTMLElement;
beforeEach(() => setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })));
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
});

async function mount(level: number, lessons: string[]) {
  const extras: Extras = { ...defaultExtras(), lessons };
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => extras, writeExtras: () => true },
  });
  store.startPlay({ mode: 'campaign', puzzle: { n: SINGLES.n, regions: SINGLES.regions, solution: SINGLES.solution }, level });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
  return store;
}

describe('a lesson before a level', () => {
  it('opens before the first level that needs a technique not yet learned, and pauses the game under it', async () => {
    const store = await mount(4, []);
    expect(host.querySelector('[data-screen="lesson"]')?.getAttribute('data-lesson')).toBe('single');
    expect(store.paused.value).toBe(true);
  });
  it('does not open before levels 1 to 3', async () => {
    await mount(3, []);
    expect(host.querySelector('[data-screen="lesson"]')).toBeNull();
    expect(host.querySelector('[data-screen="play"]')).not.toBeNull();
  });
  it('does not open again once the lesson is done', async () => {
    await mount(4, ['single']);
    expect(host.querySelector('[data-screen="lesson"]')).toBeNull();
  });
  it('Skip lesson records it, resumes the game and shows the board', async () => {
    const store = await mount(4, []);
    const skip = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Skip lesson') as HTMLButtonElement;
    await act(() => skip.click());
    expect(store.extras.value.lessons).toEqual(['single']);
    expect(store.paused.value).toBe(false);
    expect(host.querySelector('[data-screen="play"]')).not.toBeNull();
  });
});
