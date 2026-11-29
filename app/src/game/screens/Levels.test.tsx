import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { createPuzzleSource } from '../../platform/gen';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { setPuzzleSource } from '../levelFlow';
import { createNav, type Nav } from '../nav';
import { createGameStore } from '../store/store';
import type { GameStore } from '../store/types';
import { LevelsScreen } from './Levels';

let host: HTMLElement;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setPuzzleSource(createPuzzleSource({ makeWorker: () => null }));
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setPuzzleSource(null);
});

function saveWith(unlocked: number, done: Record<number, number>): SaveV2 {
  const save = defaultSave();
  save.unlocked = unlocked;
  for (const [n, stars] of Object.entries(done)) save.levels[n] = { done: true, stars, seconds: 60 };
  return save;
}

async function mount(save: SaveV2): Promise<{ store: GameStore; nav: Nav }> {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav }}><LevelsScreen /></GameCtx.Provider>, host));
  return { store, nav };
}

const tierNames = (): (string | null)[] => [...host.querySelectorAll('section.tier')].map((t) => t.getAttribute('aria-label'));
const buttonNamed = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;

describe('the level map', () => {
  it('a new player sees the tutorial with its first level to play, the 5x5 tier still closed, and one padlock preview', async () => {
    await mount(defaultSave());
    expect(tierNames()).toEqual(['Tutorial', '5×5', '6×6']);
    expect(host.querySelectorAll('.level-tile')).toHaveLength(1);
    expect(host.querySelector('.level-tile')?.getAttribute('aria-label')).toBe('Tutorial 1, play next');
    expect(host.querySelector('.tier.locked')?.textContent).toContain('Levels 16–50. Finish level 15 to unlock.');
    expect(host.textContent).toContain('15 more levels to unlock');
  });

  it('finished levels show their flames; the unlocked level is the current one; locked levels are not drawn', async () => {
    await mount(saveWith(4, { 1: 3, 2: 2, 3: 1 }));
    const tiles = [...host.querySelectorAll('.level-tile')];
    expect(tiles).toHaveLength(4);
    expect(tiles[0]?.getAttribute('aria-label')).toBe('Tutorial 1, 3 of 3 flames');
    expect(tiles[1]?.getAttribute('aria-label')).toBe('Tutorial 2, 2 of 3 flames');
    expect(tiles[2]?.querySelectorAll('.flame.on')).toHaveLength(1);
    expect(tiles[3]?.classList.contains('current')).toBe(true);
    expect(host.textContent).toContain('6 of 30 flames');
  });

  it('the tutorial and each tier show their flames and how many levels are done; stored level 11 is drawn as Level 1', async () => {
    await mount(saveWith(12, { ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, 3])), 11: 2 }));
    const heads = [...host.querySelectorAll('.tier-head')].map((h) => h.textContent);
    expect(heads[0]).toContain('30 of 30 flames');
    expect(heads[0]).toContain('10 of 10 done');
    expect(heads[1]).toContain('2 of 45 flames');
    expect(heads[1]).toContain('Levels 1–15 · 1 of 15 done');
    const tiles = [...host.querySelectorAll('.level-tile')];
    expect(tiles[10]?.getAttribute('aria-label')).toBe('Level 1, 2 of 3 flames');
    expect(tiles[10]?.querySelector('.level-num')?.textContent).toBe('1');
    expect(tiles[11]?.getAttribute('aria-label')).toBe('Level 2, play next');
  });

  it('a player past the first tier sees every tier up to theirs and the next padlock', async () => {
    const done = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i + 1, 3]));
    await mount(saveWith(30, done));
    expect(tierNames()).toEqual(['Tutorial', '5×5', '6×6', '7×7']);
    expect(host.querySelector('.tier.locked')?.textContent).toContain('Finish level 50 to unlock');
  });

  it('the endless tier has no total and no padlock after it', async () => {
    await mount(saveWith(165, {}));
    const last = [...host.querySelectorAll('section.tier')].at(-1) as HTMLElement;
    expect(last.getAttribute('aria-label')).toBe('9×9');
    expect(last.textContent).toContain('Levels 151+');
    expect(host.querySelector('.tier.locked')).toBeNull();
  });

});

describe('the level map back control', () => {
  it('has a Back button, so the map is never a dead end where there is no hardware back button', async () => {
    const { nav } = await mount(defaultSave());
    nav.push('levels');
    const back = host.querySelector('button.top-back-btn') as HTMLButtonElement;
    expect(host.querySelectorAll('button').length && [...host.querySelectorAll('button')].filter((b) => /Back$/.test(b.textContent ?? '')).length).toBe(1);
    expect(back).toBeTruthy();
    await act(() => back.click());
    expect(nav.current.value).not.toBe('levels');
  });
});

describe('the level map: playing and skipping', () => {
  it('Skip the tutorial opens Level 1 (stored 11), keeps the tutorial on the map, and is gone once past it', async () => {
    const { store, nav } = await mount(saveWith(3, { 1: 3, 2: 3 }));
    await act(async () => {
      (buttonNamed('Skip the tutorial') as HTMLElement).click();
      await Promise.resolve();
    });
    expect(store.save.value.unlocked).toBe(11);
    expect(store.level.value).toBe(11);
    expect(nav.current.value).toBe('play');
    expect(store.save.value.levels['1']?.stars).toBe(3);
    expect(store.extras.value.lessons).toContain('single'); // the tutorial's lessons count as done, so Level 1 opens straight away
    expect(Object.keys(store.save.value.levels).sort()).toEqual(['1', '2']); // skipped levels are not marked done
    render(null, host);
    host.remove();
    await mount(store.save.value);
    expect(buttonNamed('Skip the tutorial')).toBeUndefined();
    expect(host.querySelectorAll('section.tier')[0]?.querySelectorAll('.level-tile')).toHaveLength(10);
  });

  it('tapping a level starts it on the play screen (a finished level replays)', async () => {
    const { store, nav } = await mount(saveWith(4, { 1: 3 }));
    await act(async () => {
      (host.querySelector('.level-tile') as HTMLElement).click();
      await Promise.resolve();
    });
    expect(store.level.value).toBe(1);
    expect(nav.current.value).toBe('play');
  });
});
