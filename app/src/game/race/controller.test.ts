import { effect } from '@preact/signals';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPlay, placeDragon } from '../../core/board';
import { generate, todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { beginRace, watchRaceLog, prepareRace, raceBoard, raceDragons, raceErrorMessage, raceResult, raceSending, raceSendFailed, resumeRace, submitRace, watchRaceResend, watchRaceWin, type RaceDeps } from './controller';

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

describe('starting a race', () => {
  it('finds the solution itself and reads the server clock offset', async () => {
    const { store, deps } = setup();
    const prep = await prepareRace(deps);
    expect(deps.ensureIdentity).toHaveBeenCalled();
    expect('board' in prep && prep.board.serverOffset).toBe(500);
    expect(raceBoard(PUZ.regions).solution).toEqual(PUZ.solution);
    if (!('board' in prep)) throw new Error('no board');
    expect((await beginRace(store, deps, prep.board)).message).toBe('Go! The race clock is running.');
    expect(store.mode.value).toBe('race');
    expect(store.race.value).toMatchObject({ date: todayUTC(), startedAt: 1_000_000, serverOffset: 500, token: 'tok-1', mistakes: 0 });
    store.dispose();
  });
  it('explains a failed start, and says when the network is the problem', async () => {
    const { deps } = setup(defaultSave(), { today: vi.fn(async () => Promise.reject({ code: 'network' })) });
    expect(await prepareRace(deps)).toEqual({ ok: false, message: 'Dragons need internet for the race.' });
    expect(raceErrorMessage({ code: 'network' }).offline).toBe(true);
    expect(raceErrorMessage({ code: 'too_fast' }).message).toBe("That time couldn’t be counted.");
    expect(raceErrorMessage({ code: 'already_submitted' }).message).toBe('You already raced today!');
    expect(raceErrorMessage({ status: 500 }).message).toMatch(/tripped/);
  });
});

describe('finishing a race', () => {
  it('sends the dragons, hints and mistakes, keeps the result and marks the day done', async () => {
    const { store, deps } = setup();
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    store.longPress(PUZ.solution[0] === 0 ? 1 : 0); // a wrong dragon
    solveAll(store);
    expect(raceDragons(store.play.value as never)).toEqual(PUZ.solution);
    expect((await submitRace(store, deps)).ok).toBe(true);
    expect((deps.submit as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({ date: todayUTC(), startToken: 'tok-1', dragons: PUZ.solution, hints: 0, mistakes: 1 });
    expect(raceResult.value).toMatchObject({ rank: 3, total: 40, adjustedMs: 66000 });
    expect(store.save.value.race[todayUTC()]).toEqual({ done: true });
    expect(store.save.value.raceResult).toMatchObject({ rank: 3 });
    store.dispose();
  });
  it('retries a dropped connection and still lands', async () => {
    let calls = 0;
    const { store, deps } = setup(defaultSave(), { submit: vi.fn(async () => (++calls < 3 ? Promise.reject({ code: 'network' }) : RESULT)) });
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    solveAll(store);
    expect((await submitRace(store, deps)).ok).toBe(true);
    expect(calls).toBe(3);
    store.dispose();
  });
  it('an "already accepted" 409 still shows the saved result', async () => {
    const { store, deps } = setup(defaultSave(), { submit: vi.fn(async () => Promise.reject({ status: 409, code: 'conflict', body: RESULT })) });
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    solveAll(store);
    expect((await submitRace(store, deps)).ok).toBe(true);
    expect(raceResult.value?.rank).toBe(3);
    store.dispose();
  });
  it('sends the finish by itself when the last dragon lands', async () => {
    const { store, deps } = setup();
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    const stop = watchRaceWin(store, deps, effect);
    solveAll(store);
    await vi.waitFor(() => expect(deps.submit).toHaveBeenCalledOnce());
    stop();
    store.dispose();
  });
});

describe('resuming a race', () => {
  it('carries on with the saved marks, the same start time and a fresh token', async () => {
    const save = defaultSave();
    const marks = createPlay(PUZ).marks.map((_, i) => (i === PUZ.solution[0] ? 2 : 0));
    save.race[todayUTC()] = { startedAt: 999_000, serverOffset: 100, marks, hearts: 2, hintsUsed: 1, mistakes: 1, done: false };
    const { store, deps } = setup(save);
    expect(await resumeRace(store, deps)).toBe(true);
    expect(store.race.value).toMatchObject({ startedAt: 999_000, token: 'tok-1', mistakes: 1 });
    expect(store.play.value).toMatchObject({ puffs: 2, hintsUsed: 1 });
    expect(store.play.value?.marks[PUZ.solution[0] as number]).toBe(2);
    store.dispose();
  });
  it('does nothing without a started race, or when it is already done', async () => {
    const none = setup();
    expect(await resumeRace(none.store, none.deps)).toBe(false);
    const doneSave = defaultSave();
    doneSave.race[todayUTC()] = { done: true };
    const done = setup(doneSave);
    expect(await resumeRace(done.store, done.deps)).toBe(false);
  });
  it('a race solved but never sent is sent now', async () => {
    const save = defaultSave();
    const marks = createPlay(PUZ).marks.map(() => 0);
    PUZ.solution.forEach((col, row) => (marks[row * 6 + col] = 2));
    save.race[todayUTC()] = { startedAt: 999_000, serverOffset: 0, marks, hearts: 3, hintsUsed: 0, mistakes: 0, done: false };
    const { store, deps } = setup(save);
    expect(await resumeRace(store, deps)).toBe(true);
    await vi.waitFor(() => expect(deps.submit).toHaveBeenCalledOnce());
    store.dispose();
  });
});

describe('the move log', () => {
  it('records each dragon tried and each hint, with the time since the start, and sends it with the result', async () => {
    let t = 1_000_000;
    const { store, deps } = setup(defaultSave(), { now: () => t });
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    const stop = watchRaceLog(store, deps, effect);
    const wrong = PUZ.solution[0] === 0 ? 1 : 0;
    t += 3000;
    store.longPress(wrong);
    t += 1000;
    store.showHint();
    t += 1000;
    PUZ.solution.forEach((col, row) => {
      t += 500;
      store.longPress(row * 6 + col);
    });
    await submitRace(store, deps);
    const sent = (deps.submit as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { log: [number, number, string][]; mistakes: number; hints: number };
    expect(sent.log.slice(0, 2)).toEqual([[3500, wrong, 'd'], [4500, expect.any(Number), 'h']]);
    expect(sent.log.filter((e) => e[2] === 'd')).toHaveLength(7);
    expect(sent.log.at(-1)?.[0]).toBe(8500);
    expect(sent).toMatchObject({ mistakes: 1, hints: 1 });
    stop();
    store.dispose();
  });
  it('a race saved by an older app (no log in the save) sends no log, so the server uses the reported numbers', async () => {
    const save = defaultSave();
    save.race[todayUTC()] = { startedAt: 999_000, serverOffset: 0, marks: createPlay(PUZ).marks.map((_, i) => (PUZ.solution.includes(i % 6) && i === (Math.floor(i / 6)) * 6 + (PUZ.solution[Math.floor(i / 6)] as number) ? 2 : 0)), hearts: 3, hintsUsed: 0, mistakes: 0, done: false };
    const { store, deps } = setup(save);
    expect(await resumeRace(store, deps)).toBe(true);
    await vi.waitFor(() => expect(deps.submit).toHaveBeenCalledOnce());
    expect((deps.submit as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).not.toHaveProperty('log');
    store.dispose();
  });
});

describe('a finished race can always be sent', () => {
  it('a move log too long for the server (dozens of restarts) is left out, and the numbers are reported instead', async () => {
    const { store, deps } = setup();
    const ready = await prepareRace(deps);
    if (!('board' in ready)) throw new Error('no board');
    await beginRace(store, deps, ready.board);
    const race = store.race.peek();
    if (!race) throw new Error('no race');
    for (let i = 0; i < 450; i++) race.log.push([i, 1, 'd']);
    solveAll(store);
    await submitRace(store, deps);
    const body = (deps.submit as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { log?: unknown; dragons: number[] };
    expect(body.log).toBeUndefined();
    expect(body.dragons).toEqual(PUZ.solution);
  });

  it('a log of ordinary length is sent', async () => {
    const { store, deps } = setup();
    const ready = await prepareRace(deps);
    if (!('board' in ready)) throw new Error('no board');
    await beginRace(store, deps, ready.board);
    store.race.peek()?.log.push([10, -1, 'h']);
    solveAll(store);
    await submitRace(store, deps);
    const body = (deps.submit as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { log?: unknown[] };
    expect(body.log?.length).toBe(1 + PUZ.n);
  });
});

/** A race finished while the server cannot be reached; goOnline lets the next send through. */
const down = (): Promise<never> => Promise.reject({ code: 'network' });
async function finishOffline() {
  let online = false;
  const submit = vi.fn(async () => (online ? RESULT : down()));
  const { store, deps } = setup(defaultSave(), { submit });
  const prep = await prepareRace(deps);
  if (!('board' in prep)) throw new Error('no board');
  await beginRace(store, deps, prep.board);
  PUZ.solution.forEach((col, row) => store.longPress(row * 6 + col));
  expect(store.play.value?.done).toBe(true);
  const outcome = await submitRace(store, deps);
  return { store, deps, submit, outcome, goOnline: () => (online = true) };
}

describe('a race refused because the player is banned', () => {
  it('the start says the race is unavailable; the finish is sent once, not retried, and offers Retry', async () => {
    const banned = (): Promise<never> => Promise.reject({ code: 'banned', status: 403 });
    const refused = setup(defaultSave(), { start: vi.fn(banned) });
    const ready = await prepareRace(refused.deps);
    if (!('board' in ready)) throw new Error('no board');
    expect(await beginRace(refused.store, refused.deps, ready.board)).toEqual({ ok: false, message: 'Race unavailable right now. Practice instead.' });
    refused.store.dispose();

    const submit = vi.fn(banned);
    const { store, deps } = setup(defaultSave(), { submit });
    const prep = await prepareRace(deps);
    if (!('board' in prep)) throw new Error('no board');
    await beginRace(store, deps, prep.board);
    PUZ.solution.forEach((col, row) => store.longPress(row * 6 + col));
    expect((await submitRace(store, deps)).ok).toBe(false);
    expect(submit).toHaveBeenCalledOnce();
    expect(raceSendFailed.value).toBe(true);
    store.dispose();
  });
});

describe('a finish that cannot be sent', () => {
  it('says so, and keeps the finished board with every dragon in the save', async () => {
    const { store, outcome, submit } = await finishOffline();
    expect(outcome.ok).toBe(false);
    expect(submit).toHaveBeenCalledTimes(4); // the first send and its three retries
    expect(raceSendFailed.value).toBe(true);
    expect(raceResult.value).toBeNull();
    const saved = store.save.value.race[todayUTC()];
    expect(saved?.done).toBe(false);
    expect(saved?.marks?.filter((m) => m === 2)).toHaveLength(6);
    store.dispose();
    expect(store.save.value.race[todayUTC()]?.marks?.filter((m) => m === 2)).toHaveLength(6);
  });

  it('a reload shows the board finished and sends it again', async () => {
    const first = await finishOffline();
    first.store.dispose();
    raceSendFailed.value = false;
    const { store, deps } = setup(first.store.save.value);
    expect(await resumeRace(store, deps)).toBe(true);
    expect(store.play.value?.done).toBe(true);
    await vi.waitFor(() => expect(deps.submit).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(raceResult.value?.rank).toBe(3));
    expect(store.save.value.race[todayUTC()]).toEqual({ done: true });
    store.dispose();
  });

  it('sends again by itself when the connection comes back or the app returns, one send at a time', async () => {
    const { store, deps, submit, goOnline } = await finishOffline();
    const fire: Record<'online' | 'resume', () => void> = { online: () => undefined, resume: () => undefined };
    const stop = watchRaceResend(store, deps, {
      onOnline: (fn) => ((fire.online = fn), () => undefined),
      onResume: (fn) => ((fire.resume = fn), () => undefined),
    });
    submit.mockClear();
    fire.resume(); // still offline: one more round of sends, then the message again
    await vi.waitFor(() => expect(raceSending.value).toBe(false));
    expect(submit).toHaveBeenCalledTimes(4);
    expect(raceSendFailed.value).toBe(true);
    submit.mockClear();
    goOnline();
    fire.online();
    fire.online();
    fire.resume();
    await vi.waitFor(() => expect(raceResult.value?.rank).toBe(3));
    expect(submit).toHaveBeenCalledOnce();
    expect(raceSendFailed.value).toBe(false);
    expect(store.save.value.race[todayUTC()]).toEqual({ done: true });
    store.dispose();
    expect(store.save.value.race[todayUTC()]).toEqual({ done: true });
    fire.online();
    expect(submit).toHaveBeenCalledOnce();
    stop();
  });
});
