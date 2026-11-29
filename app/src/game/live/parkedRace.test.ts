// A parked game and a Daily Race at launch. The order is fixed and tested:
//   1. a race started today and not finished comes first (a timed mode is never paused): the parked game is not
//      touched at launch;
//   2. if the race really resumes, the parked game stays parked until the race is over, and is put back then;
//   3. if the race does not resume (no network, another day's board), the parked game is put back at once;
//   4. with no race waiting, the parked game is restored at launch and the race step leaves it alone.
import { effect } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { generate } from '../../core/puzzle';
import { launchGame } from '../boot';
import { raceResult, raceWaiting, resumeRace, type RaceDeps } from '../race/controller';
import type { RaceInfo } from '../store/types';
import { openTab, playMatch, runningGame, see, type Disk, type Seen, type Tab } from './parkedKit';
import { afterBootRace } from './parkedRace';

const SOLO = levelPuzzle(12);
const MATCH = generate(6, 4242);
const RACE = generate(6, 777);
const TODAY = '2026-11-18';
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${TODAY}T10:00:00Z`));
});
afterEach(() => {
  vi.useRealTimers();
  raceResult.value = null;
});

function raceDeps(over: Partial<RaceDeps> = {}): RaceDeps {
  return {
    today: async () => ({ date: TODAY, n: 6, regions: RACE.regions, engine: 1, serverNow: Date.now() }),
    start: async (date) => ({ date, startToken: 'tok-1', startedAt: Date.now() - 60_000 }),
    submit: vi.fn(),
    ensureIdentity: async () => null,
    leaderboard: vi.fn(),
    now: () => Date.now(),
    sleep: async () => undefined,
    ...over,
  };
}

/** A game parked for a match, the app killed during it. With `race`, a Daily Race was started earlier today and left unfinished. */
async function killedMidMatch(o: { race: boolean }): Promise<{ disk: Disk; before: Seen; text: string }> {
  const { disk, tab } = runningGame(SOLO, tick);
  if (o.race) {
    const entry = { startedAt: Date.now() - 60_000, serverOffset: 0, marks: Array<number>(36).fill(0), hearts: 3, hintsUsed: 0, mistakes: 0, done: false };
    tab.store.updateSave((save) => ({ ...save, race: { [TODAY]: entry } }));
  }
  const before = see(tab);
  expect((await tab.parking.park({ roomCode: 'ABC234' })).ok).toBe(true);
  const text = disk.parked as string;
  playMatch(tab, MATCH, tick);
  tab.store.dispose();
  tab.parking.dispose();
  return { disk, before, text };
}

/** The boot order of game/boot.ts: the launch decision, then the race step. */
async function boot(disk: Disk, deps: RaceDeps): Promise<{ tab: Tab; resumed: boolean }> {
  const tab = openTab(disk);
  const waiting = raceWaiting(tab.store.save.peek(), TODAY);
  await launchGame(tab.store, tab.nav, tab.parking);
  const resumed = await resumeRace(tab.store, deps);
  afterBootRace({ resumed, waiting, store: tab.store, nav: tab.nav, parked: tab.parking, watch: effect });
  await vi.advanceTimersByTimeAsync(0);
  return { tab, resumed };
}

describe('restore while a race is running', () => {
  it('answers "timed" and touches nothing: the race board, its clock and the parked key stay', async () => {
    const { disk, tab } = runningGame(SOLO, tick);
    await tab.parking.park();
    const text = disk.parked;
    const info: RaceInfo = { date: TODAY, startedAt: Date.now() - 60_000, serverOffset: 0, token: 'tok', mistakes: 0, log: [], logOk: true };
    tab.store.startPlay({ mode: 'race', puzzle: RACE, date: TODAY });
    tab.store.setRace(info);
    tab.store.tap(3);
    const play = tab.store.play.peek();
    const adopt = vi.spyOn(tab.store, 'adopt');
    expect(await tab.parking.restore()).toEqual({ status: 'timed' });
    expect(adopt).not.toHaveBeenCalled();
    expect(tab.store.play.peek()).toBe(play);
    expect(tab.store.paused.peek()).toBe(false);
    expect(disk.parked).toBe(text);
    tick(2000);
    expect(tab.store.elapsedMs.peek()).toBe(62_000); // still on the server clock
    tab.store.setRace(null);
    expect(await tab.parking.restore()).toMatchObject({ status: 'restored' });
  });

  it('with nothing parked the answer is still "none"', async () => {
    const { tab } = runningGame(SOLO, tick);
    tab.store.setRace({ date: TODAY, startedAt: 0, serverOffset: 0, token: null, mistakes: 0, log: [], logOk: true });
    expect(await tab.parking.restore()).toEqual({ status: 'none' });
  });
});

describe('a parked game and an unfinished Daily Race at launch', () => {
  it('the race wins: it resumes on the play screen and the parked game stays parked', async () => {
    const { disk, text } = await killedMidMatch({ race: true });
    const { tab, resumed } = await boot(disk, raceDeps());
    expect(resumed).toBe(true);
    expect(tab.store.mode.peek()).toBe('race');
    expect(tab.store.race.peek()).not.toBeNull();
    expect(tab.store.held.peek()).toBe(false);
    expect(tab.nav.current.peek()).toBe('play');
    expect(disk.parked, 'still parked').toBe(text);
    expect(tab.errors).toEqual([]);
  });

  it('when the race is over the parked game is put back, whole', async () => {
    const { disk, before } = await killedMidMatch({ race: true });
    const { tab } = await boot(disk, raceDeps());
    tick(5000);
    tab.store.setRace(null); // the player leaves the race result
    tab.nav.reset('daily');
    await vi.advanceTimersByTimeAsync(0);
    expect(see(tab)).toEqual(before);
    expect(tab.store.held.peek()).toBe(true);
    expect(tab.store.race.peek()).toBeNull();
    expect(disk.parked).toBeNull();
    expect(disk.stale).toBeNull();
  });

  it('the race could not be resumed (no network): the parked game is put back at once', async () => {
    const { disk, before } = await killedMidMatch({ race: true });
    const { tab, resumed } = await boot(disk, raceDeps({ today: async () => Promise.reject({ code: 'network' }) }));
    expect(resumed).toBe(false);
    expect(see(tab)).toEqual(before);
    expect(tab.store.held.peek()).toBe(true);
    expect(disk.parked).toBeNull();
  });
});

describe('a parked game and no race at launch', () => {
  it('the parked game is restored at launch and the race step does not replace it', async () => {
    const { disk, before } = await killedMidMatch({ race: false });
    const today = vi.fn(raceDeps().today);
    const { tab, resumed } = await boot(disk, raceDeps({ today }));
    expect(resumed).toBe(false);
    expect(today, 'no race request is made').not.toHaveBeenCalled();
    expect(see(tab)).toEqual(before);
    expect(tab.store.mode.peek()).toBe('campaign');
    expect(tab.store.held.peek()).toBe(true);
    expect(disk.parked).toBeNull();
  });

  it('a finished race today does not hold the parked game back', async () => {
    const { disk, before } = await killedMidMatch({ race: false });
    disk.save = { ...disk.save, race: { [TODAY]: { done: true } } };
    const tab = openTab(disk);
    expect(raceWaiting(tab.store.save.peek(), TODAY)).toBe(false);
    expect(await launchGame(tab.store, tab.nav, tab.parking)).toEqual({ kind: 'parked' });
    expect(see(tab)).toEqual(before);
  });
});
