// The stale parked game guard. A restore that failed keeps the parked key for the next launch. If the player
// has carried on with the same board from the normal save in the meantime, the parked game is the older one: it must
// not be put back over the newer progress. The snapshot records a mark of the normal save's entry at park time
// (`saveMark`); restore compares it with the entry now.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { generate } from '../../core/puzzle';
import { defaultSave } from '../../platform/saveTypes';
import { newDisk, openTab, parkedOn, playMatch, relaunch, restoredButKept, runningGame, see, setStack, type Disk, type Kept, type Tab } from './parkedKit';
import { NO_ENTRY, ownMark, savedMark } from './parkedStale';

const SOLO = levelPuzzle(12);
const MATCH = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

const kept = (game: { disk: Disk; tab: Tab } = runningGame(SOLO, tick)): Promise<Kept> => restoredButKept(game, MATCH, tick);

describe('the mark of the normal save, written into the snapshot at park time', () => {
  it('is the mark of the saved entry of the parked level, taken after the save was flushed', async () => {
    const { disk, tab } = runningGame(SOLO, tick);
    await tab.parking.park();
    const snap = parkedOn(disk);
    expect(snap.saveMark).toMatch(/^[0-9a-f]{8}$/);
    expect(snap.saveMark).toBe(savedMark(disk.save, snap));
    expect(snap.saveMark, 'the entry is the one this game writes').toBe(ownMark(snap.play, snap.elapsedMs));
  });

  it('is "none" for a replay of a finished level, a tester jump and a snapshot with no board', async () => {
    const replay = newDisk({ save: { ...defaultSave(), unlocked: 20, levels: { '12': { done: true, stars: 3, seconds: 40 } } } });
    const a = openTab(replay);
    a.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
    a.store.tap(3);
    await a.parking.park();
    expect(parkedOn(replay).saveMark).toBe(NO_ENTRY);
    expect(replay.save.levels['12']).toEqual({ done: true, stars: 3, seconds: 40 });

    const jump = newDisk({ save: { ...defaultSave(), unlocked: 5 } });
    const b = openTab(jump);
    b.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
    b.store.tap(3);
    await b.parking.park();
    expect(parkedOn(jump).saveMark).toBe(NO_ENTRY);

    const empty = newDisk();
    await openTab(empty).parking.park();
    expect(parkedOn(empty).saveMark).toBe(NO_ENTRY);
  });

  it('a daily game is marked from save.daily[date]', async () => {
    const disk = newDisk();
    const tab = openTab(disk);
    tab.store.startPlay({ mode: 'daily', puzzle: MATCH, date: '2026-11-18' });
    tab.store.tap(4);
    await tab.parking.park();
    const snap = parkedOn(disk);
    expect(snap.saveMark).toBe(savedMark(disk.save, { mode: 'daily', level: null, date: '2026-11-18' }));
    expect(snap.saveMark).not.toBe(NO_ENTRY);
  });

  it('stored text without the mark is not a snapshot that may be restored', async () => {
    const { disk, tab } = runningGame(SOLO, tick);
    await tab.parking.park();
    const rest: Partial<ReturnType<typeof parkedOn>> = parkedOn(disk);
    delete rest.saveMark;
    disk.parked = JSON.stringify(rest);
    const again = relaunch({ disk, tab });
    expect(await again.parking.restore()).toEqual({ status: 'failed' });
    expect(disk.parked).toBe(JSON.stringify(rest));
  });
});

describe('the normal save is unchanged since the park', () => {
  it('restores at the next launch, exactly as before', async () => {
    const k = await kept();
    const again = relaunch(k);
    expect(await again.parking.restore()).toMatchObject({ status: 'restored' });
    expect(see(again)).toEqual(k.before);
    expect(k.disk.parked).toBeNull();
    expect(k.disk.stale).toBeNull();
  });

  it('restores again in the same session while the cover has not been tapped', async () => {
    const k = await kept();
    expect(await k.tab.parking.restore()).toMatchObject({ status: 'restored' });
    expect(see(k.tab)).toEqual(k.before);
    expect(k.tab.store.held.peek()).toBe(true);
  });

  it('a replay (never in the normal save) restores at the next launch', async () => {
    const disk = newDisk({ save: { ...defaultSave(), unlocked: 20, levels: { '12': { done: true, stars: 3, seconds: 40 } } } });
    const tab = openTab(disk);
    tab.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
    for (const cell of [1, 2, 8]) tab.store.tap(cell);
    tick(2000);
    setStack(tab.nav, ['home', 'levels', 'play']);
    const k = await kept({ disk, tab });
    const again = relaunch(k);
    expect(await again.parking.restore()).toMatchObject({ status: 'restored' });
    expect(see(again)).toEqual(k.before);
    expect(disk.save.levels['12']).toEqual({ done: true, stars: 3, seconds: 40 });
  });
});

describe("the restore's own save is never mistaken for the player playing on", () => {
  it('a crash between "flush" and "delete": the relaunch restores, it does not supersede', async () => {
    const first = runningGame(SOLO, tick);
    const before = see(first.tab);
    await first.tab.parking.park();
    first.tab.store.dispose();
    first.tab.parking.dispose();
    let armed = true;
    const tab = openTab(first.disk, {
      afterStep(step) {
        if (step !== 'flush' || !armed) return;
        armed = false;
        throw new Error('crash after flush');
      },
    });
    playMatch(tab, MATCH, tick);
    const writes = first.disk.saveWrites;
    expect(await tab.parking.restore()).toEqual({ status: 'failed' });
    expect(first.disk.saveWrites, 'the flush did write the normal save').toBeGreaterThan(writes);
    const again = relaunch({ disk: first.disk, tab });
    expect(await again.parking.restore()).toMatchObject({ status: 'restored' });
    expect(see(again)).toEqual(before);
    expect(first.disk.stale).toBeNull();
  });

  it('a tester jump whose level opened during the match: the flush writes an entry where there was none, and it still restores', async () => {
    const disk = newDisk({ save: { ...defaultSave(), unlocked: 5 } });
    const first = openTab(disk);
    first.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
    for (const cell of [1, 2, 8]) first.store.tap(cell);
    tick(2000);
    setStack(first.nav, ['home', 'play']);
    const before = see(first);
    await first.parking.park();
    expect(parkedOn(disk).saveMark).toBe(NO_ENTRY);
    first.store.updateSave((save) => ({ ...save, unlocked: 20 })); // a sync during the match
    playMatch(first, MATCH, tick);
    disk.faults.removeFails = true;
    expect(await first.parking.restore()).toEqual({ status: 'failed' });
    disk.faults.removeFails = false;
    expect(disk.save.levels['12']?.marks, 'the flush wrote it').toEqual(before.play?.marks);
    const again = relaunch({ disk, tab: first });
    expect(await again.parking.restore()).toMatchObject({ status: 'restored' });
    expect(see(again)).toEqual(before);
  });

  it('restoring twice in a row from the same text gives the same state both times', async () => {
    const k = await kept();
    const again = relaunch(k);
    expect(await again.parking.restore()).toMatchObject({ status: 'restored' });
    const once = see(again);
    k.disk.parked = k.text; // as if the delete had never reached the disk
    expect(await again.parking.restore()).toMatchObject({ status: 'restored' });
    expect(see(again)).toEqual(once);
    expect(k.disk.stale).toBeNull();
  });
});
