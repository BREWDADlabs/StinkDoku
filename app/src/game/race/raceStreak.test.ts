// A finished Daily Race counts the daily streak (and so the calendar and the streak badges), once per UTC day.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { earned } from '../../core/badges';
import { placeDragon } from '../../core/board';
import { generate, todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { beginRace, prepareRace, raceResult, raceSending, raceSendFailed, submitRace, type RaceDeps } from './controller';

const PUZ = generate(6, 12345);
const RESULT = { accepted: true, elapsedMs: 61000, penaltyMs: 5000, adjustedMs: 66000, rank: 3, total: 40, streak: 2, bestStreak: 4, flagged: false };

function setup(save: SaveV2 = defaultSave(), over: Partial<RaceDeps> = {}) {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const deps: RaceDeps = {
    today: vi.fn(async () => ({ date: todayUTC(), n: 6, regions: PUZ.regions, engine: 1, serverNow: 1_000_500 })),
    start: vi.fn(async (date: string) => ({ date, startToken: 'tok-1', startedAt: 1_000_000 })),
    submit: vi.fn(async () => RESULT),
    ensureIdentity: vi.fn(async () => null),
    leaderboard: vi.fn(),
    now: () => 1_000_000,
    sleep: async () => undefined,
    ...over,
  };
  return { store, deps };
}
const solveAll = (store: ReturnType<typeof setup>['store']): void => {
  store.patchPlay((p) => PUZ.solution.reduce((acc, col, row) => placeDragon(acc, row * 6 + col), p));
};
afterEach(() => {
  raceResult.value = null;
  raceSending.value = false;
  raceSendFailed.value = false;
});

/** The UTC day before a date. */
const dayBefore = (date: string): string => new Date(Date.parse(date + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);

/** Starts and solves today's race on a store over `save`; `submit` decides what the server says. */
async function finishRace(save: SaveV2, submit: RaceDeps['submit'] = vi.fn(async () => RESULT)) {
  const { store, deps } = setup(save, { submit });
  const prep = await prepareRace(deps);
  if (!('board' in prep)) throw new Error('no board');
  await beginRace(store, deps, prep.board);
  solveAll(store);
  return { store, deps, outcome: await submitRace(store, deps) };
}

describe('a finished race counts the daily streak', () => {
  it('a sent race counts once for its UTC day; a second result for the same day does not', async () => {
    const { store, deps } = await finishRace(defaultSave());
    // The server's answer says 2 (yesterday was raced on another device): that is the count shown here too.
    expect(store.save.value).toMatchObject({ streak: 2, lastDaily: todayUTC() });
    expect(store.save.value.stats.bestStreak).toBe(2);
    // The same day's result again (a repeated submit returns the saved result).
    expect((await submitRace(store, deps)).ok).toBe(true);
    expect(store.save.value).toMatchObject({ streak: 2, lastDaily: todayUTC() });
    store.dispose();
  });

  it('a race that could not be sent counts nothing yet, and counts once it is sent', async () => {
    let online = false;
    const submit = vi.fn(async () => (online ? RESULT : Promise.reject({ code: 'network' })));
    const { store, deps, outcome } = await finishRace(defaultSave(), submit);
    expect(outcome.ok).toBe(false);
    expect(store.save.value).toMatchObject({ streak: 0, lastDaily: '' });
    online = true;
    expect((await submitRace(store, deps)).ok).toBe(true);
    expect(store.save.value).toMatchObject({ streak: 2, lastDaily: todayUTC() });
    store.dispose();
  });

  it('a race never finished does not count', async () => {
    const { store, deps } = setup();
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    store.longPress(PUZ.solution[0] as number);
    store.flush();
    expect(store.save.value).toMatchObject({ streak: 0, lastDaily: '' });
    store.dispose();
  });

});

describe('what players already have is kept', () => {
  it('a build 49 save with a practice streak of 12 loads unchanged, and a race finished today makes it 13', async () => {
    const yesterday = dayBefore(todayUTC());
    const old: SaveV2 = {
      ...defaultSave(),
      unlocked: 30,
      levels: { 11: { done: true, stars: 3, seconds: 40 } },
      daily: { [yesterday]: { done: true, stars: 3, seconds: 70 }, [dayBefore(yesterday)]: { done: true, stars: 2, seconds: 95 } },
      streak: 12,
      lastDaily: yesterday,
      stats: { games: 40, stars: 100, bestStreak: 12, totalTime: 4000, wins: 300 },
    };
    const { store, deps } = setup(structuredClone(old));
    expect(store.save.value).toEqual(old);
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    solveAll(store);
    expect((await submitRace(store, deps)).ok).toBe(true);
    const now = store.save.value;
    expect(now).toMatchObject({ streak: 13, lastDaily: todayUTC(), unlocked: 30, levels: old.levels, daily: old.daily });
    expect(now.stats).toEqual({ ...old.stats, bestStreak: 13 });
    store.dispose();
  });

  it('badges already earned stay, and a race (not practice) earns the streak badge', async () => {
    const yesterday = dayBefore(todayUTC());
    const save: SaveV2 = { ...defaultSave(), streak: 6, lastDaily: yesterday, stats: { ...defaultSave().stats, bestStreak: 6 } };
    // Earned earlier (recorded in extras, as on a phone that has since reset its progress).
    const extras = { badges: { 'daily-30': '2026-10-01', 'first-level': '2026-09-01' } };
    expect(earned(save, extras)).toEqual(['first-level', 'daily-30']);
    const { store } = await finishRace(structuredClone(save));
    expect(store.save.value.streak).toBe(7);
    expect(earned(store.save.value, extras)).toEqual(['first-level', 'daily-7', 'daily-30']);
    store.dispose();
  });
});
