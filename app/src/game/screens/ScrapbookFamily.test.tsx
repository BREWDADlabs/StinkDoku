import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { DRAGONS } from '../../brand/dragons';
import type { LibraryScene } from '../../platform/scenes';
import type { SceneLibrary } from '../../platform/sceneLibrary';
import { defaultExtras, defaultSave, defaultSettings, type Extras } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { setSceneLibrary } from '../services';
import { createGameStore } from '../store/store';
import { FamilyScreen } from './Family';
import { ScrapbookScreen } from './Scrapbook';

const scene = (id: string): LibraryScene => ({ id, name: `Scene ${id}`, alt: `Picture ${id}`, file: `${id}.webp`, w: 4, h: 3, source: 'bundled' });
const SCENES = ['a', 'b', 'c', 'd'].map(scene);

function fakeLibrary(): SceneLibrary {
  return {
    loadBundled: async () => SCENES,
    syncRemote: async () => [],
    prefetch: async () => 0,
    download: async () => true, isSaved: () => false,
    urlFor: async (s) => `scenes/${s.file}`,
    pick: () => null,
    markShown: () => undefined,
    available: () => SCENES,
    missing: () => [],
    all: () => SCENES,
    clearLocal: async () => undefined,
  };
}

let host: HTMLElement;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setSceneLibrary(fakeLibrary());
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setSceneLibrary(null);
});

async function mount(ui: () => preact.JSX.Element, extras: Extras = defaultExtras()) {
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => extras, writeExtras: () => true },
  });
  const nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav }}>{ui()}</GameCtx.Provider>, host);
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { store, nav };
}

describe('Scrapbook', () => {
  it('gives no total until the online list has been asked for, so the goal does not move later', async () => {
    let listed!: () => void;
    const more = [...SCENES, scene('e'), scene('f')];
    let online = false;
    setSceneLibrary({ ...fakeLibrary(), all: () => (online ? more : SCENES), syncRemote: () => new Promise((done) => (listed = () => ((online = true), done([])))) });
    await mount(() => <ScrapbookScreen />);
    expect(host.querySelectorAll('.pic')).toHaveLength(4); // the pictures inside the app show at once
    expect(host.textContent).not.toContain('of 4 found');
    await act(async () => { listed(); await new Promise((r) => setTimeout(r, 0)); });
    expect(host.textContent).toContain('0 of 6 found');
    expect(host.querySelectorAll('.pic')).toHaveLength(6);
  });
  it('shows N of M found, filled slots with caption and outlines for the rest', async () => {
    const extras = { ...defaultExtras(), scenes: { b: { first: '2026-11-10', level: 7 }, d: { first: '2026-11-12', level: null } } };
    await mount(() => <ScrapbookScreen />, extras);
    expect(host.textContent).toContain('2 of 4 found');
    expect(host.querySelectorAll('.pic.found')).toHaveLength(2);
    expect(host.querySelectorAll('.pic.empty')).toHaveLength(2);
    expect(host.querySelector('.pic.empty')?.getAttribute('aria-label')).toBe('Not found yet');
    // a locked page is the padlock picture, with the way to unlock it written under it
    const lock = host.querySelector('.pic.empty img.ui-art-scrapbook-locked');
    expect([lock?.getAttribute('src'), lock?.getAttribute('alt')]).toEqual(['art/ui/scrapbook-locked.webp', '']);
    expect(host.querySelectorAll('.pic.empty img.ui-art-scrapbook-locked')).toHaveLength(2);
    expect(host.querySelector('.pic.empty')?.textContent).toContain('Win a level to find it');
    expect(host.querySelector('.pic.found figcaption')?.textContent).toContain('Scene b');
    expect(host.querySelector('.pic.found figcaption')?.textContent).toContain('First seen Nov 10, tutorial 7');
    expect(host.querySelector('.pic.found img')?.getAttribute('alt')).toBe('Picture b');
    expect(host.querySelector('img.ui-art-scrapbook-empty')).toBeNull(); // the empty-book picture is only for an empty book
  });
  it('a new player sees all outlines and a hint to win a level', async () => {
    await mount(() => <ScrapbookScreen />);
    expect(host.textContent).toContain('0 of 4 found');
    expect(host.textContent).toContain('Win a level to find one');
    expect(host.querySelectorAll('.pic.empty')).toHaveLength(4);
    const art = host.querySelector('img.ui-art-scrapbook-empty');
    expect(art?.getAttribute('src')).toBe('art/ui/scrapbook-empty.webp');
    expect(art?.getAttribute('alt')).toBe('');
    expect(art?.getAttribute('loading')).toBe('lazy');
  });
});

describe('Family', () => {
  it('lists nine dragons with their trait and how many times each was placed', async () => {
    const counts = Array<number>(10).fill(0);
    counts[0] = 1;
    counts[2] = 25;
    await mount(() => <FamilyScreen />, { ...defaultExtras(), dragonCounts: counts });
    const rows = [...host.querySelectorAll('.family-row')];
    expect(rows).toHaveLength(9);
    expect(rows[0]?.textContent).toContain(DRAGONS[0]?.trait);
    expect(rows[0]?.textContent).toContain('Placed 1 time');
    expect(rows[2]?.textContent).toContain('Placed 25 times');
    expect(rows[5]?.textContent).toContain('Not placed yet');
    expect(host.textContent).toContain('Nine dragons live here.');
    expect(host.textContent).not.toContain('Dorothy');
  });

  it('a player from before the change to nine: the pocket dragon on the eighth area has that area\'s count plus the old tenth', async () => {
    await mount(() => <FamilyScreen />, { ...defaultExtras(), dragonCounts: [40, 0, 0, 0, 0, 0, 0, 12, 5, 3] });
    const rows = [...host.querySelectorAll('.family-row')];
    expect(rows.map((r) => r.querySelector('strong')?.textContent).slice(6)).toEqual(['Walter', 'Loretta', 'Silas']);
    expect(rows[7]?.querySelector('img')?.getAttribute('src')).toBe('art/dragons/dragon-08-mint-gold.webp');
    expect(rows[7]?.textContent).toContain('The one who celebrates.');
    expect(rows[7]?.textContent).toContain('Placed 15 times');
    expect(rows[8]?.textContent).toContain('Placed 5 times');
    expect(rows[0]?.textContent).toContain('Placed 40 times');
  });
});
