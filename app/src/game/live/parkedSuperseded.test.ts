// A parked game that is older than what the player has now. After a failed restore the player carried on:
// more marks, the level finished, the entry deleted or changed by a sync. The newer progress wins: restore answers
// "superseded", does not adopt the board, moves the parked text to the -stale key and clears the slot.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { generate } from '../../core/puzzle';
import { defaultSave } from '../../platform/saveTypes';
import { KEYS, PARKED_STALE_KEY } from '../../platform/storage';
import { launchGame } from '../boot';
import { newDisk, openTab, relaunch, restoredButKept, runningGame, see, setStack, type Disk, type Kept, type Tab } from './parkedKit';
import { startCampaign } from '../levelFlow';

const SOLO = levelPuzzle(12);
const MATCH = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

const kept = (game: { disk: Disk; tab: Tab } = runningGame(SOLO, tick)): Promise<Kept> => restoredButKept(game, MATCH, tick);

/** The player taps the Welcome back cover and scratches two more squares. */
function playOn(tab: Tab): void {
  tab.store.hold(false);
  tab.store.tap(20);
  tab.store.tap(23);
  tick(3000);
}

describe('the player carried on after a failed restore: the newer progress wins', () => {
  it('more marks: the next launch does not adopt the parked board, and resumes the newer one', async () => {
    const k = await kept();
    playOn(k.tab);
    const newer = see(k.tab);
    expect(newer.play?.marks).not.toEqual(k.before.play?.marks);
    const again = relaunch(k);
    expect(await launchGame(again.store, again.nav, again.parking)).toEqual({ kind: 'resume', mode: 'campaign', level: 12 });
    await startCampaign(again.store, 12); // what Home's Resume button does
    expect(again.store.play.peek()?.marks).toEqual(newer.play?.marks);
    expect(again.store.held.peek()).toBe(false);
    expect(k.disk.save.levels['12']?.marks).toEqual(newer.play?.marks);
    expect(k.disk.parked, 'the slot is cleared').toBeNull();
    expect(k.disk.stale, 'the older game is kept aside').toBe(k.text);
    expect(again.errors).toEqual([]);
  });

  it('answers "superseded" with the id of the parked game, and a second call finds nothing', async () => {
    const k = await kept();
    playOn(k.tab);
    const again = relaunch(k);
    expect(await again.parking.restore()).toEqual({ status: 'superseded', id: (JSON.parse(k.text) as { id: string }).id });
    expect(again.store.play.peek(), 'the board is not adopted').toBeNull();
    expect(await again.parking.restore()).toEqual({ status: 'none' });
  });

  it('the level was finished: its result stays, nothing is put back over it', async () => {
    const k = await kept();
    k.tab.store.hold(false);
    k.tab.store.restart();
    SOLO.solution.forEach((col, row) => k.tab.store.longPress(row * SOLO.n + col));
    expect(k.disk.save.levels['12']?.done).toBe(true);
    const result = k.disk.save.levels['12'];
    const again = relaunch(k);
    expect(await again.parking.restore()).toMatchObject({ status: 'superseded' });
    expect(k.disk.save.levels['12']).toEqual(result);
    expect(again.store.play.peek()).toBeNull();
    expect(k.disk.stale).toBe(k.text);
  });

  it('the entry was finished on another device and synced in', async () => {
    const k = await kept();
    k.tab.store.dispose();
    k.tab.parking.dispose();
    k.disk.save = { ...k.disk.save, levels: { ...k.disk.save.levels, '12': { done: true, stars: 2, seconds: 77 } } };
    const again = openTab(k.disk);
    expect(await again.parking.restore()).toMatchObject({ status: 'superseded' });
    expect(k.disk.save.levels['12']).toEqual({ done: true, stars: 2, seconds: 77 });
  });
});

describe('the player carried on in the same session', () => {
  it('in the same session: the live board the player is on is left exactly as it is', async () => {
    const k = await kept();
    playOn(k.tab);
    const newer = see(k.tab);
    expect(await k.tab.parking.restore()).toMatchObject({ status: 'superseded' });
    expect(see(k.tab)).toEqual(newer);
    expect(k.tab.store.held.peek()).toBe(false);
    expect(k.tab.nav.stack.peek()).toEqual(['home', 'levels', 'play']); // the board is live, so the stack is still good
    expect(k.disk.stale).toBe(k.text);
  });

  it('in the same session, a replay the normal save never holds: the live board decides', async () => {
    const disk = newDisk({ save: { ...defaultSave(), unlocked: 20, levels: { '12': { done: true, stars: 3, seconds: 40 } } } });
    const tab = openTab(disk);
    tab.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
    tab.store.tap(1);
    setStack(tab.nav, ['home', 'levels', 'play']);
    const k = await kept({ disk, tab });
    playOn(tab);
    const newer = see(tab);
    expect(await tab.parking.restore()).toMatchObject({ status: 'superseded' });
    expect(see(tab)).toEqual(newer);
    expect(disk.save.levels['12']).toEqual({ done: true, stars: 3, seconds: 40 });
    expect(disk.stale).toBe(k.text);
  });
});

describe('what is left when the parked board is not put back', () => {
  it('the entry was deleted (progress reset): the parked board does not bring it back', async () => {
    const k = await kept();
    k.tab.store.dispose();
    k.tab.parking.dispose();
    k.disk.save = { ...k.disk.save, levels: {} };
    const again = openTab(k.disk);
    expect(await again.parking.restore()).toMatchObject({ status: 'superseded' });
    expect(again.store.play.peek()).toBeNull();
    expect(k.disk.save.levels).toEqual({});
    expect(k.disk.parked).toBeNull();
    expect(k.disk.stale).toBe(k.text);
  });

  /** A superseded parked game whose screen stack was `stack`, restored in a fresh launch. */
  async function supersededWith(stack: Parameters<typeof setStack>[1]): Promise<Tab> {
    const game = runningGame(SOLO, tick);
    setStack(game.tab.nav, stack);
    const k = await kept(game);
    playOn(k.tab);
    const again = relaunch(k);
    expect(await again.parking.restore()).toMatchObject({ status: 'superseded' });
    return again;
  }

  it('a stack without the board screen is restored as it was', async () => {
    const tab = await supersededWith(['home', 'friends']);
    expect(tab.nav.stack.peek()).toEqual(['home', 'friends']);
    expect(tab.store.screen.peek()).toBe('friends');
  });

  it('a stack that ends on the board, with no board live, keeps only the screens under it', async () => {
    expect((await supersededWith(['home', 'levels', 'play'])).nav.stack.peek()).toEqual(['home', 'levels']);
    expect((await supersededWith(['play'])).nav.stack.peek()).toEqual(['home']);
  });

  it('when the parked text cannot be moved aside: failed, and the key is kept for the next launch', async () => {
    const k = await kept();
    playOn(k.tab);
    const newer = see(k.tab);
    k.disk.faults.staleFails = true;
    expect(await k.tab.parking.restore()).toEqual({ status: 'failed' });
    expect(k.disk.parked).toBe(k.text);
    expect(see(k.tab)).toEqual(newer);
    k.disk.faults.staleFails = false;
    expect(await k.tab.parking.restore()).toMatchObject({ status: 'superseded' });
    expect(k.disk.parked).toBeNull();
  });

  it('the -stale key is one the storage adapter owns (so "Delete my data" removes it)', () => {
    expect(PARKED_STALE_KEY).toBe('stinky-dragons-parked-v1-stale');
    expect(KEYS).toContain(PARKED_STALE_KEY);
  });
});

