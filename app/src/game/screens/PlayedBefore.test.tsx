// "Played before? Link a device" is the way a player moving to a new phone gets their game back, so it is there from the
// first moment on a first-run device: on the first board whether or not the coach is talking, on Home after Back, and
// gone once the player has won a level or this device has an identity.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { levelPuzzle } from '../../core/levels';
import { clearCreds, saveCreds } from '../../platform/save';
import { storage } from '../../platform/storage';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { setAccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { coachSkipped } from '../play/Coach';
import { createNav } from '../nav';
import { createGameStore } from '../store/store';
import { fakeServices } from '../settings/fakeServices';
import { HomeScreen } from './Home';
import { PlayScreen } from './Play';

let host: HTMLElement;
beforeEach(async () => {
  await storage.init();
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setAccountServices(fakeServices());
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
  coachSkipped.value = false;
  clearCreds('bad_auth');
});

const LINK = 'Played before?';
const has = (): boolean => [...host.querySelectorAll('button')].some((b) => b.textContent?.startsWith(LINK));

function storeFor(save: SaveV2) {
  return createGameStore({ persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
}
async function mountPlay(save: SaveV2, level: number) {
  const store = storeFor(save);
  const p = levelPuzzle(level);
  store.startPlay({ mode: 'campaign', puzzle: { n: p.n, regions: p.regions, solution: p.solution }, level });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><PlayScreen /></GameCtx.Provider>, host));
  return store;
}
async function mountHome(save: SaveV2) {
  const store = storeFor(save);
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><HomeScreen /></GameCtx.Provider>, host));
  return store;
}
const won = (level: string): SaveV2 => ({ ...defaultSave(), unlocked: 2, levels: { [level]: { done: true, stars: 3, seconds: 40 } } as SaveV2['levels'] });

describe('on the first board of a first-run device', () => {
  it('is offered with the first tip and stays; inside the tutorial the header’s Skip the tutorial is the only skip', async () => {
    const store = await mountPlay(defaultSave(), 1);
    expect(has()).toBe(true);
    const buttons = (): string[] => [...host.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(buttons().filter((b) => b.startsWith('Skip'))).toEqual(['Skip the tutorial']);
    await act(() => store.longPress(levelPuzzle(1).solution[0] as number)); // the first dragon: now it is the second tip
    expect(buttons().filter((b) => b.startsWith('Skip'))).toEqual(['Skip the tutorial']);
    expect(has()).toBe(true);
  });
  it('replaying a tutorial board later, the tips can be skipped', async () => {
    const store = await mountPlay({ ...defaultSave(), unlocked: 20 }, 2);
    await act(() => store.longPress(levelPuzzle(2).solution[0] as number));
    const skipTips = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Skip the tips') as HTMLButtonElement;
    await act(() => skipTips.click());
    expect(coachSkipped.value).toBe(true);
  });
  it('stays while the first level is started but not won, and opens the link-code sheet', async () => {
    const save = defaultSave();
    save.levels['1'] = { done: false, elapsed: 12 } as unknown as SaveV2['levels'][string];
    await mountPlay(save, 1);
    expect(has()).toBe(true);
    const link = [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(LINK)) as HTMLButtonElement;
    await act(() => link.click());
    expect(document.body.textContent).toContain('Enter a link code');
  });
  it('is not offered once a level was won, or on a later level', async () => {
    await mountPlay(won('1'), 1);
    expect(has()).toBe(false);
  });
});

describe('on Home', () => {
  it('a first-run device sees it (so it is still there after Back from the first board)', async () => {
    await mountHome(defaultSave());
    expect(has()).toBe(true);
  });
  it('a device that started level 1 but has not won yet still sees it', async () => {
    const save = defaultSave();
    save.levels['1'] = { done: false, elapsed: 12 } as unknown as SaveV2['levels'][string];
    await mountHome(save);
    expect(has()).toBe(true);
  });
  it('opens the link-code sheet', async () => {
    await mountHome(defaultSave());
    const link = [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(LINK)) as HTMLButtonElement;
    await act(() => link.click());
    expect(document.body.textContent).toContain('Enter a link code');
  });
  it('is gone after a win, or when the device already has an identity', async () => {
    await mountHome(won('1'));
    expect(has()).toBe(false);
    render(null, host);
    host.remove();
    saveCreds({ deviceId: 'd1', deviceKey: 'k1', nickname: 'Test Dragon 01' });
    await mountHome(defaultSave());
    expect(has()).toBe(false);
  });
});
