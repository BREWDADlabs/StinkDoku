// A Daily Race and a head-to-head match are never parked and never paused, and a finished board is not
// parked either (its win is already in the save). Park says why and touches nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import type { RaceInfo } from '../store/types';
import { newDisk, openTab, type Disk, type Tab } from './parkedKit';

const PUZZLE = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

function open(): { disk: Disk; tab: Tab; pause: ReturnType<typeof vi.spyOn>; hold: ReturnType<typeof vi.spyOn>; capture: ReturnType<typeof vi.spyOn> } {
  const disk = newDisk();
  const tab = openTab(disk);
  return { disk, tab, pause: vi.spyOn(tab.store, 'pause'), hold: vi.spyOn(tab.store, 'hold'), capture: vi.spyOn(tab.store, 'capture') };
}

const raceInfo = (): RaceInfo => ({ date: '2026-11-18', startedAt: Date.now() - 60_000, serverOffset: 1500, token: 'tok', mistakes: 0, log: [], logOk: true });

describe('timed modes are never parked', () => {
  it('a Daily Race: park refuses, pause is never called, and the race clock is unaffected', async () => {
    const { disk, tab, pause, hold, capture } = open();
    const { store } = tab;
    store.startPlay({ mode: 'race', puzzle: PUZZLE, date: '2026-11-18' });
    store.setRace(raceInfo());
    store.tap(3);
    tick(1000);
    expect(store.elapsedMs.peek()).toBe(62_500); // the server clock: 60 s before the start, 1.5 s offset, 1 s played
    const play = store.play.peek();
    const writes = disk.saveWrites;

    expect(await tab.parking.park({ roomCode: 'ABC234' })).toEqual({ ok: false, reason: 'timed' });

    expect(pause).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(disk.parked).toBeNull();
    expect(store.paused.peek()).toBe(false);
    expect(store.held.peek()).toBe(false);
    expect(store.play.peek()).toBe(play); // the very same board object
    expect(disk.saveWrites).toBe(writes);
    tick(2000);
    expect(store.elapsedMs.peek()).toBe(64_500); // still following the server clock, with no gap
    store.tap(4);
    expect(store.play.peek()?.marks[4]).toBe(1);
  });

  it('a head-to-head match: park refuses, pause is never called, and the match clock keeps running', async () => {
    const { disk, tab, pause, hold } = open();
    const { store } = tab;
    store.startPlay({ mode: 'h2h', puzzle: PUZZLE, date: '2026-11-18' });
    tick(1000);
    const play = store.play.peek();

    expect(await tab.parking.park()).toEqual({ ok: false, reason: 'timed' });

    expect(pause).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
    expect(disk.parked).toBeNull();
    expect(store.paused.peek()).toBe(false);
    expect(store.play.peek()).toBe(play);
    tick(2000);
    expect(store.elapsedMs.peek()).toBe(3000);
  });

});

describe('other games that are not parked', () => {
  it('a race still on the server clock refuses even when another board is open', async () => {
    const { disk, tab, pause } = open();
    tab.store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 1 });
    tab.store.setRace(raceInfo());
    expect(await tab.parking.park()).toEqual({ ok: false, reason: 'timed' });
    expect(pause).not.toHaveBeenCalled();
    expect(disk.parked).toBeNull();
  });

  it('a board that was just won refuses (its win is in the save; the results are on screen)', async () => {
    const { disk, tab, pause } = open();
    const { store } = tab;
    store.startPlay({ mode: 'campaign', puzzle: PUZZLE, level: 1 });
    PUZZLE.solution.forEach((col, row) => store.longPress(row * PUZZLE.n + col));
    expect(store.win.peek()).not.toBeNull();
    expect(await tab.parking.park()).toEqual({ ok: false, reason: 'finished' });
    expect(pause).not.toHaveBeenCalled();
    expect(disk.parked).toBeNull();
    expect(store.win.peek()).not.toBeNull();
    expect(disk.save.levels['1']?.done).toBe(true);
  });
});
