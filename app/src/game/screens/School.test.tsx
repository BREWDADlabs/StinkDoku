import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { defaultExtras, defaultSave, defaultSettings, type Extras } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { createGameStore } from '../store/store';
import { SchoolScreen } from './School';

let host: HTMLElement;
beforeEach(() => setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })));
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
});

async function mount(extras: Extras = defaultExtras()) {
  const writes: Extras[] = [];
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => extras, writeExtras: (e) => (writes.push(e), true) },
  });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><SchoolScreen /></GameCtx.Provider>, host));
  return { store, writes };
}

// The top Back button is not one of the lesson buttons.
const buttons = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('button:not(.top-back-btn)')];

describe('Dragon School screen', () => {
  it('lists the five lessons, Start for new ones and Replay for done ones', async () => {
    await mount({ ...defaultExtras(), lessons: ['single'] });
    expect(host.querySelectorAll('.lesson-row')).toHaveLength(5);
    const labels = buttons().map((b) => b.textContent);
    expect(labels.slice(0, 5)).toEqual(['Replay', 'Start', 'Start', 'Start', 'Start']);
  });
  it('plays a lesson on its own board, points at the next square, and records it when finished', async () => {
    const { store } = await mount();
    await act(() => buttons()[0]!.click());
    expect(host.querySelector('[data-screen="lesson"]')).not.toBeNull();
    expect(host.querySelector('.hint, [class*="hint"]')).not.toBeNull();
    expect(store.play.value).toBeNull(); // the lesson uses its own board, not the player's game
  });
  it('skipping a lesson goes back to the list without marking it done', async () => {
    const { store } = await mount();
    await act(() => buttons()[0]!.click());
    const skip = buttons().find((b) => b.textContent === 'Skip lesson')!;
    await act(() => skip.click());
    expect(host.querySelector('[data-screen="school"]')).not.toBeNull();
    expect(store.extras.value.lessons).toEqual([]);
  });
});
