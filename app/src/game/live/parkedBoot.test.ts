// The boot path: the app is opened again with a parked key on the device (it was killed during a match).
// The parked game is restored before the normal launch decision, which is then skipped.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { generate } from '../../core/puzzle';
import { PARKED_KEY, storage } from '../../platform/storage';
import { launchGame, realPersistence } from '../boot';
import { createNav } from '../nav';
import { createGameStore } from '../store/store';
import { newDisk, openTab, parkedOn, persistenceOf, playMatch, runningGame, see, setStack, type Disk, type Seen, type Tab } from './parkedKit';
import { createParking } from './parked';

const SOLO = levelPuzzle(12);
const MATCH = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, String(value)), removeItem: (key) => void map.delete(key), clear: () => map.clear(), key: () => null, length: 0 };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
  vi.stubGlobal('localStorage', fakeStorage());
  vi.stubGlobal('sessionStorage', fakeStorage());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Parks the game, plays a match over it, and kills the app (the tab and its lock are gone). */
async function killedMidMatch(game: { disk: Disk; tab: Tab }): Promise<{ disk: Disk; before: Seen }> {
  const before = see(game.tab);
  expect((await game.tab.parking.park({ roomCode: 'ABC234' })).ok).toBe(true);
  playMatch(game.tab, MATCH, tick);
  game.tab.store.dispose();
  game.tab.parking.dispose();
  return { disk: game.disk, before };
}

describe('opening the app with a parked game on the device', () => {
  it('restores it before the launch decision: the full game, the nav stack, the clock, held behind the cover', async () => {
    const { disk, before } = await killedMidMatch(runningGame(SOLO, tick));
    expect(disk.save.levels['12']?.marks).toEqual(before.play?.marks); // the normal save is the second copy
    const tab = openTab(disk);
    expect(await launchGame(tab.store, tab.nav, tab.parking)).toEqual({ kind: 'parked' });
    expect(see(tab)).toEqual(before);
    expect(before.paused).toBe(false);
    expect(before.play?.undo.length).toBeGreaterThan(0); // more than the normal save could give back
    expect(before.play?.redo.length).toBeGreaterThan(0);
    expect(before.hint).not.toBeNull();
    expect(tab.nav.current.value).toBe('play');
    expect(tab.store.held.peek()).toBe(true);
    expect(disk.parked).toBeNull();
  });

  it('a paused game left behind on another screen: the game comes back paused and the app opens on that screen', async () => {
    const game = runningGame(SOLO, tick);
    game.tab.store.pause();
    setStack(game.tab.nav, ['home', 'friends']);
    const { disk, before } = await killedMidMatch(game);
    const tab = openTab(disk);
    expect(await launchGame(tab.store, tab.nav, tab.parking)).toEqual({ kind: 'parked' });
    expect(see(tab)).toEqual(before);
    expect(tab.store.paused.peek()).toBe(true);
    expect(tab.nav.stack.peek()).toEqual(['home', 'friends']);
    expect(disk.parked).toBeNull();
  });

});

describe('a parked key with no board in it', () => {
  it('no board at all (the player was on the Friends screen): the screen stack comes back and no board appears', async () => {
    const disk = newDisk();
    const first = openTab(disk);
    setStack(first.nav, ['home', 'friends']);
    const { before } = await killedMidMatch({ disk, tab: first });
    expect(before.play).toBeNull();
    expect(parkedOn(disk)).toMatchObject({ mode: null, play: null, nav: ['home', 'friends'] });
    const tab = openTab(disk);
    expect(await launchGame(tab.store, tab.nav, tab.parking)).toEqual({ kind: 'parked' });
    expect(see(tab)).toEqual(before);
    expect(tab.store.play.peek()).toBeNull();
    expect(tab.store.held.peek()).toBe(false); // nothing to hold
    expect(disk.parked).toBeNull();
  });

  it('no board, restored in the same session: the match board is cleared away', async () => {
    const disk = newDisk();
    const tab = openTab(disk);
    setStack(tab.nav, ['home', 'friends']);
    const before = see(tab);
    await tab.parking.park();
    playMatch(tab, MATCH, tick);
    expect(tab.store.mode.peek()).toBe('h2h');
    expect((await tab.parking.restore()).status).toBe('restored');
    expect(see(tab)).toEqual(before);
    expect(tab.store.mode.peek()).toBeNull();
    expect(tab.store.held.peek()).toBe(false);
  });

});

describe('when there is nothing to restore at boot', () => {
  it('a launch with nothing parked makes no tab id and takes no lock', async () => {
    const store = createGameStore({ persistence: persistenceOf(newDisk()) });
    const nav = createNav({ minimize: () => undefined });
    const request = vi.fn();
    vi.stubGlobal('navigator', { locks: { request } });
    await storage.init();
    expect((await launchGame(store, nav, createParking({ store, nav }))).kind).not.toBe('parked');
    expect(sessionStorage.getItem('sd-tab-id')).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(store.held.peek()).toBe(false);
  });

  it('no parked key: the normal launch decision runs', async () => {
    const game = runningGame(SOLO, tick);
    game.tab.store.flush();
    game.tab.store.dispose();
    const tab = openTab(game.disk);
    expect(await launchGame(tab.store, tab.nav, tab.parking)).toEqual({ kind: 'resume', mode: 'campaign', level: 12 });
    // The app opens on Home, where the big button offers to resume; nothing is started by the launch itself.
    expect(tab.store.play.peek()).toBeNull();
    expect(tab.store.held.peek()).toBe(false);
  });

  it('a parked key that cannot be restored: the key is kept and the normal launch runs', async () => {
    const { disk } = await killedMidMatch(runningGame(SOLO, tick));
    const broken = (disk.parked as string).slice(0, 200);
    disk.parked = broken;
    const tab = openTab(disk);
    expect(await launchGame(tab.store, tab.nav, tab.parking)).toEqual({ kind: 'resume', mode: 'campaign', level: 12 });
    expect(disk.parked).toBe(broken);
    expect(tab.errors.length).toBe(1);
  });

  it('a parked key owned by another open tab: left alone, and the normal launch runs', async () => {
    const game = runningGame(SOLO, tick);
    await game.tab.parking.park();
    playMatch(game.tab, MATCH, tick);
    const text = game.disk.parked;
    const tab = openTab(game.disk);
    expect((await launchGame(tab.store, tab.nav, tab.parking)).kind).toBe('resume');
    expect(game.disk.parked).toBe(text);
    expect(tab.errors).toEqual([]);
  });
});

describe('with the real storage and the real save', () => {
  it('parks under stinky-dragons-parked-v1 and restores after a relaunch', async () => {
    await storage.init();
    const open = (): Tab => {
      const store = createGameStore({ persistence: realPersistence });
      const nav = createNav({ minimize: () => undefined });
      return { store, nav, parking: createParking({ store, nav }), errors: [] };
    };
    const first = open();
    first.store.updateSave((save) => ({ ...save, unlocked: 20 }));
    first.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
    for (const cell of [1, 2, 8]) first.store.tap(cell);
    first.store.undo();
    tick(3000);
    setStack(first.nav, ['home', 'play']);
    const before = see(first);
    expect(await first.parking.park()).toMatchObject({ ok: true });
    const stored = JSON.parse(localStorage.getItem(PARKED_KEY) ?? 'null') as { v: number; play: { undo: unknown[] } };
    expect(stored.v).toBe(1);
    expect(stored.play.undo.length).toBe(2);
    expect(localStorage.getItem('stinky-dragons-v2')).toContain('"12"');
    playMatch(first, MATCH, tick);
    first.store.dispose();
    first.parking.dispose();

    expect(sessionStorage.getItem('sd-tab-id')).toMatch(/^[0-9a-f-]{36}$/); // this tab's id, made when it first parked
    const second = open();
    expect(await launchGame(second.store, second.nav, second.parking)).toEqual({ kind: 'parked' });
    expect(see(second)).toEqual(before);
    expect(localStorage.getItem(PARKED_KEY)).toBeNull();
    expect(storage.get(PARKED_KEY)).toBeNull();
    second.store.dispose();
  });
});
