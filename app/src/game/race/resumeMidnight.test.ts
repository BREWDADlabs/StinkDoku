import { afterEach, describe, expect, it, vi } from 'vitest';
import { placeDragon } from '../../core/board';
import { generate, todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { raceResult, raceSending, raceSendFailed, resumeRace, submitRace, waitingRaceDate, type RaceDeps } from './controller';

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

describe('a race left over midnight UTC', () => {
  const HOUR = 3_600_000;
  const yesterday = (): string => new Date(Date.parse(`${todayUTC()}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const racing = (ago: number, extra: Record<string, unknown> = {}): SaveV2 => {
    const save = defaultSave();
    save.race[yesterday()] = { startedAt: Date.now() - ago, serverOffset: 0, hearts: 3, hintsUsed: 0, mistakes: 0, done: false, ...extra };
    return save;
  };
  const boardOf = (date?: string) => ({ date: date ?? todayUTC(), n: 6, regions: PUZ.regions, engine: 1, serverNow: Date.now() });

  it('is offered for resuming, and only while the server still takes its result', () => {
    expect(waitingRaceDate(racing(2 * HOUR))).toBe(yesterday());
    expect(waitingRaceDate(racing(23 * HOUR))).toBe(yesterday());
    expect(waitingRaceDate(racing(24 * HOUR))).toBeNull();
    expect(waitingRaceDate(racing(2 * HOUR, { done: true }))).toBeNull();
    expect(waitingRaceDate(racing(2 * HOUR, { startedAt: undefined }))).toBeNull();
    const both = racing(2 * HOUR);
    both.race[todayUTC()] = { startedAt: Date.now() - HOUR, done: false };
    expect(waitingRaceDate(both)).toBe(todayUTC());
  });

  it('resumes with yesterday\'s board and a fresh token for yesterday, and finishes on yesterday\'s board', async () => {
    const { store, deps } = setup(racing(HOUR), { now: () => Date.now(), today: vi.fn(async (date?: string) => boardOf(date)) });
    expect(await resumeRace(store, deps)).toBe(true);
    expect(deps.today).toHaveBeenCalledWith(yesterday());
    expect(deps.start).toHaveBeenCalledWith(yesterday());
    expect(store.race.value).toMatchObject({ date: yesterday(), token: 'tok-1' });
    solveAll(store);
    await submitRace(store, deps);
    expect(deps.submit).toHaveBeenCalledWith(expect.objectContaining({ date: yesterday(), startToken: 'tok-1' }));
    store.dispose();
  });

  it('is left alone when the server cannot give yesterday\'s board (an older server answers with today\'s) or refuses the start', async () => {
    const old = setup(racing(HOUR), { now: () => Date.now(), today: vi.fn(async () => boardOf()) });
    expect(await resumeRace(old.store, old.deps)).toBe(false);
    expect(old.deps.start).not.toHaveBeenCalled();
    const refused = setup(racing(HOUR), { now: () => Date.now(), today: vi.fn(async (date?: string) => boardOf(date)), start: vi.fn(async () => { throw Object.assign(new Error('wrong_date'), { status: 400 }); }) });
    expect(await resumeRace(refused.store, refused.deps)).toBe(false);
    expect(refused.store.race.value).toBeNull();
  });

  it('asks for today\'s board without a date when today\'s race is the one resumed', async () => {
    const save = defaultSave();
    save.race[todayUTC()] = { startedAt: 999_000, serverOffset: 0, hearts: 3, hintsUsed: 0, mistakes: 0, done: false };
    const { store, deps } = setup(save);
    expect(await resumeRace(store, deps)).toBe(true);
    expect(deps.today).toHaveBeenCalledWith(undefined);
    store.dispose();
  });
});
