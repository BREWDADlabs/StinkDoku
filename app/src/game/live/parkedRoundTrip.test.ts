// The round trip: 500 generated solo games are parked, the store is used for a head-to-head match, and the
// game is restored. Everything the player had must come back deep-equal. Even indexes restore in the same session
// (the match ended); odd indexes restore after a relaunch (the app was killed during the match).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import type { GameStore } from '../store/types';
import { buildScenario, KINDS, STACKS, type Scenario } from './parkedGen';
import { openTab, parkedOn, playMatch, see, type Seen, type Tab } from './parkedKit';

const MATCH = generate(6, 4242);
const COUNT = 500;
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

interface Tally {
  kinds: Record<string, number>;
  flags: Record<string, number>;
  stacks: Set<string>;
}

function count(tally: Tally, s: Scenario, before: Seen): void {
  const play = before.play;
  const add = (flag: string, on: boolean): void => {
    if (on) tally.flags[flag] = (tally.flags[flag] ?? 0) + 1;
  };
  tally.kinds[s.kind] = (tally.kinds[s.kind] ?? 0) + 1;
  tally.stacks.add(before.nav.join('>'));
  add('undo', Boolean(play && play.undo.length > 0));
  add('redo', Boolean(play && play.redo.length > 0));
  add('hintsUsed', Boolean(play && play.hintsUsed > 0));
  add('hintOnScreen', before.hint !== null);
  add('secondWind', Boolean(play?.secondWindUsed));
  add('relaxed', Boolean(play?.relaxed));
  add('strict', !play?.relaxed);
  add('wrongs', (play?.wrongs ?? 0) > 0);
  add('paused', before.paused);
  add('running', !before.paused);
  add('losses', before.lossCount > 0);
  add('lost', Boolean(play?.lost));
  add('daily', before.mode === 'daily');
  add('clock', before.elapsedMs > 0);
}

/** Parks, plays a match over it, restores (in the same session or after a relaunch) and returns the tab the game is now in. */
async function roundTrip(s: Scenario): Promise<Tab> {
  const parked = await s.tab.parking.park({ roomCode: 'ABC234' });
  expect(parked.ok, `state ${s.index} parks`).toBe(true);
  expect(s.disk.parked).not.toBeNull();
  playMatch(s.tab, MATCH, tick);
  const relaunch = s.index % 2 === 1;
  if (relaunch) {
    s.tab.store.dispose();
    s.tab.parking.dispose(); // the tab is gone, and its Web Lock with it
  }
  const tab = relaunch ? openTab(s.disk, { tabId: `gen-${s.index}` }) : s.tab;
  const restored = await tab.parking.restore();
  expect(restored.status, `state ${s.index} restores`).toBe('restored');
  return tab;
}

function expectClockRuns(store: GameStore, before: Seen): void {
  const over = Boolean(before.play?.lost);
  tick(1000);
  expect(store.elapsedMs.peek()).toBe(before.elapsedMs + (before.paused || over ? 0 : 1000));
}

async function checkOne(index: number, tally: Tally): Promise<void> {
  const s = buildScenario(index, tick);
  const before = see(s.tab);
  count(tally, s, before);
  const snapshotAt = s.disk.saveWrites;
  const tab = await roundTrip(s);
  const label = `state ${index} (${s.kind})`;
  expect(see(tab), label).toEqual(before);
  expect(tab.store.win.peek(), label).toBeNull();
  expect(tab.store.race.peek(), label).toBeNull();
  expect(s.disk.parked, `${label}: the parked key is gone after a good restore`).toBeNull();
  expect(tab.errors, label).toEqual([]);
  expect(tab.store.held.peek(), `${label}: the board waits behind the cover`).toBe(true);
  tick(3000);
  expect(tab.store.elapsedMs.peek(), `${label}: the clock is stopped while held`).toBe(before.elapsedMs);
  tab.store.hold(false);
  expect(see(tab), `${label}: after the tap`).toEqual(before);
  expectClockRuns(tab.store, before);
  expect(s.disk.saveWrites).toBeGreaterThanOrEqual(snapshotAt);
  tab.store.dispose();
}

describe('park, play a match, restore', () => {
  it(`gives back all of ${COUNT} generated games, deep-equal`, async () => {
    const tally: Tally = { kinds: {}, flags: {}, stacks: new Set() };
    for (let index = 0; index < COUNT; index++) await checkOne(index, tally);
    // The generator really covered every kind of game, every flag and every screen stack.
    for (const kind of KINDS) expect(tally.kinds[kind], kind).toBe(COUNT / KINDS.length);
    const atLeast: Record<string, number> = { undo: 300, redo: 100, hintsUsed: 150, hintOnScreen: 40, secondWind: 15, relaxed: 100, strict: 200, wrongs: 200, paused: 150, running: 150, losses: 30, lost: 5, daily: 125, clock: 300 };
    for (const [flag, min] of Object.entries(atLeast)) expect(tally.flags[flag] ?? 0, flag).toBeGreaterThanOrEqual(min);
    expect(tally.stacks.size).toBe(STACKS.length);
  }, 120_000);

  it('is reproducible: the same index builds the same game', () => {
    const a = see(buildScenario(137, tick).tab);
    vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
    const b = see(buildScenario(137, tick).tab);
    expect(a).toEqual(b);
  });

  it('writes the whole game into the snapshot, with the double-tap window cleared', async () => {
    const s = buildScenario(3, tick);
    s.tab.store.resume();
    s.tab.store.tap(0); // leaves lastTap set
    const before = see(s.tab);
    expect(s.tab.store.play.peek()?.lastTap).not.toBeNull();
    await s.tab.parking.park({ roomCode: null });
    const snap = parkedOn(s.disk);
    expect(snap).toMatchObject({ v: 1, roomCode: null, tabId: 'gen-3', nav: before.nav, mode: before.mode, level: before.level, date: before.date, paused: before.paused, elapsedMs: before.elapsedMs });
    expect(snap.play).toEqual(before.play);
    expect(snap.play?.lastTap).toBeNull();
    expect(snap.checksum).toMatch(/^[0-9a-f]{8}$/);
    expect(snap.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
