import { effect } from '@preact/signals';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generate, todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { beginRace, prepareRace, raceResult, raceSending, raceSendFailed, resumeRace, submitRace, watchRaceLog, type RaceDeps } from './controller';

// The race's move log is saved with the race, so a race resumed after the app was closed still sends its log and its
// result still ranks (a result with no log is kept off the leaderboard).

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
afterEach(() => {
  raceResult.value = null;
  raceSending.value = false;
  raceSendFailed.value = false;
});

describe('the move log across a restart', () => {
  it('the log is saved with the race, and a resumed race sends it, so the result still ranks', async () => {
    let t = 1_000_000;
    const { store, deps } = setup(defaultSave(), { now: () => t });
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    const stop = watchRaceLog(store, deps, effect);
    const first = PUZ.solution[0] as number;
    t += 2000;
    store.longPress(first); // row 0's dragon
    store.flush();
    const saved = store.save.peek().race[todayUTC()];
    expect(saved?.log).toEqual([[expect.any(Number), first, 'd']]);
    stop();
    store.dispose();

    // The app is closed and opened again: the race resumes from the save and finishes.
    const again = setup(JSON.parse(JSON.stringify({ ...store.save.peek() })), { now: () => t });
    expect(await resumeRace(again.store, again.deps)).toBe(true);
    const stop2 = watchRaceLog(again.store, again.deps, effect);
    PUZ.solution.forEach((col, row) => {
      if (row === 0) return;
      t += 500;
      again.store.longPress(row * 6 + col);
    });
    await submitRace(again.store, again.deps);
    const body = (again.deps.submit as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as { log?: [number, number, string][] };
    expect(body.log?.[0]).toEqual(saved?.log?.[0]);
    expect(body.log?.filter((e) => e[2] === 'd')).toHaveLength(PUZ.n);
    stop2();
    again.store.dispose();
  });
});
