// The ranked daily race. Everyone gets the same 6x6 board; the time is the server's clock, so the race keeps
// running when the app is paused, left or closed. A wrong dragon adds seconds, a hint adds seconds, and a repeated
// submit returns the saved result, so a dropped connection at the finish is retried instead of losing the race.
import { signal } from '@preact/signals';
import { t } from '../../brand/strings';
import { createPlay, DRAGON, isWon, START_PUFFS, type Mark, type Play } from '../../core/board';
import { countSolutions, todayUTC, type Puzzle } from '../../core/puzzle';
import { recordRaceDay } from '../../core/winning';
import { apiErrorMessage, withRetry, isTransientError } from '../../platform/api';
import { routes } from '../../platform/apiRoutes';
import type { DailyResult, DailyToday, Leaderboard } from '../../platform/apiTypes';
import { friendsApi } from '../../platform/friends';
import type { SavedRace } from '../../platform/saveTypes';
import { afterRace } from '../leaderboardWatch';
import { waitingRaceDate } from './resumeDay';

export { raceWaiting, waitingRaceDate } from './resumeDay';
import type { GameStore } from '../store/types';

export interface RaceDeps {
  /** Today's board, or the board of `date` (yesterday, for a race resumed after midnight UTC). */
  today: (date?: string) => Promise<DailyToday>;
  start: (date: string) => Promise<{ date: string; startToken: string; startedAt: number }>;
  submit: (body: Record<string, unknown>) => Promise<DailyResult>;
  /** The leaderboard for a day, for everyone or for friends. */
  leaderboard: (date: string, scope: 'global' | 'friends') => Promise<Leaderboard>;
  /** Registers this device first when it has no online identity yet. */
  ensureIdentity: () => Promise<unknown>;
  now: () => number;
  /** Waits between retries of a submit (tests pass an instant one). */
  sleep?: (ms: number) => Promise<unknown>;
}

export const realRaceDeps = (ensureIdentity: () => Promise<unknown>): RaceDeps => ({
  today: (date) => routes.dailyToday(date),
  start: (date) => routes.dailyStart(date),
  submit: (body) => routes.dailySubmit(body as never),
  ensureIdentity,
  leaderboard: (date, scope) => (scope === 'friends' ? friendsApi.friendsLeaderboard(date) : routes.dailyLeaderboard(date, { limit: 50 })) as Promise<Leaderboard>,
  now: () => Date.now(),
});

export interface RaceResultView {
  date: string;
  elapsedMs: number;
  penaltyMs: number;
  adjustedMs: number;
  rank: number;
  total: number;
  streak: number;
  flagged: boolean;
}

/** The result of today's race, once there is one; the Play screen shows it. */
export const raceResult = signal<RaceResultView | null>(null);
/** True while the finish is being sent. */
export const raceSending = signal(false);
/** True when the last send of a finished race failed: the Play screen offers Retry, and it is sent again on its own. */
export const raceSendFailed = signal(false);

export interface SendFailure {
  body: string;
  /** Retry can help, and the send is tried again by itself when the connection or the app comes back. */
  canRetry: boolean;
}
/** Why the last send failed, in the player's words. */
export const raceSendFailure = signal<SendFailure>({ body: '', canRetry: true });

/** Only the connection, a timeout, a server fault, a rate limit or a sign-in hiccup clear up by themselves; any other refusal comes back the same. */
function sendFailure(error: ErrorLike): SendFailure {
  if (error.code === 'network') return { body: t('race.sendFailedBody'), canRetry: true };
  const status = error.status ?? 0;
  if (isTransientError(error) || status < 400 || status === 401 || status === 408) return { body: `${raceErrorMessage(error).message} ${t('race.sendAgain')}`, canRetry: true };
  if (error.code === 'bad_token') return { body: t('race.sendFromDaily'), canRetry: false }; // a resume fetches a fresh token
  return { body: error.code === 'already_submitted' ? raceErrorMessage(error).message : t('race.refused'), canRetry: false };
}

/** The longest move log the server takes (MAX_LOG_ENTRIES in src/worker/daily.js). */
const MAX_LOG_ENTRIES = 400;

export interface Outcome {
  ok: boolean;
  message: string;
}
type ErrorLike = { code?: string; status?: number; message?: string; body?: unknown };

/** Plain words for what went wrong; `offline` tells the caller to show the offline state. */
export function raceErrorMessage(error: unknown): { message: string; offline: boolean } {
  const e = (error ?? {}) as ErrorLike;
  if (e.code === 'network') return { message: t('msg.raceNeedInternet'), offline: true };
  if (e.code === 'too_fast') return { message: t('msg.raceTooFast'), offline: false };
  if (e.code === 'already_submitted') return { message: t('msg.raceAlready'), offline: false };
  return { message: apiErrorMessage(e, 'Race unavailable right now. Practice instead.'), offline: false };
}

const fail = (error: unknown): Outcome => ({ ok: false, message: raceErrorMessage(error).message });

/** The board from the server's regions; its solution is found here (the server never sends it). */
export function raceBoard(regions: number[]): Puzzle {
  const n = Math.round(Math.sqrt(regions.length));
  return { n, regions, solution: countSolutions(n, regions).first ?? [] };
}

/** The column of the dragon in each row, or -1 when a row has none (what the server checks). */
export function raceDragons(play: Play): number[] {
  const { n } = play.puzzle;
  return Array.from({ length: n }, (_, row) => {
    const i = play.marks.findIndex((m, k) => m === DRAGON && Math.floor(k / n) === row);
    return i < 0 ? -1 : i % n;
  });
}

/** Today's race board as the Ready sheet holds it until the player starts. */
export interface RaceBoard {
  date: string;
  regions: number[];
  serverOffset: number;
}

/** Asks for today's board. `serverOffset` is how far the server's clock is ahead of this device's. */
async function fetchBoard(deps: RaceDeps, date?: string): Promise<RaceBoard> {
  const today = await deps.today(date);
  return { date: today.date, regions: today.regions, serverOffset: today.serverNow - deps.now() };
}

/** Puts the race on the store: the board, the server clock, and (when resuming) the saved marks. */
function setup(store: GameStore, board: RaceBoard, start: { startedAt: number; startToken: string }, stored: SavedRace | null): void {
  const puzzle = raceBoard(board.regions);
  const cells = puzzle.n * puzzle.n;
  const hearts = stored?.hearts ?? START_PUFFS;
  store.startPlay({ mode: 'race', puzzle, date: board.date });
  store.patchPlay((play) => ({ ...createPlay(puzzle, hearts), ...restored(play, stored, cells) }));
  store.setRace({ date: board.date, startedAt: stored?.startedAt ?? start.startedAt, serverOffset: board.serverOffset, token: start.startToken, mistakes: stored ? (stored.mistakes ?? START_PUFFS - hearts) : 0, ...savedLog(stored) });
  raceResult.value = null;
  raceSendFailed.value = false;
}

/** What a saved race puts back on the board: its marks when they fit the board (finished when they solve it), and its hint count. */
function restored(play: Play, stored: SavedRace | null, cells: number): Partial<Play> {
  if (!stored?.marks || stored.marks.length !== cells) return { hintsUsed: stored?.hintsUsed ?? play.hintsUsed };
  const marks = [...stored.marks] as Mark[];
  return { marks, hintsUsed: stored.hintsUsed ?? 0, done: isWon({ ...play, marks }) };
}

/** Fetches today's board for the Ready sheet. */
export async function prepareRace(deps: RaceDeps): Promise<{ board: RaceBoard } | Outcome> {
  try {
    await deps.ensureIdentity();
    return { board: await fetchBoard(deps) };
  } catch (error) {
    return fail(error);
  }
}

/** Starts the clock: the server gives the start time and a token the result is submitted with. */
export async function beginRace(store: GameStore, deps: RaceDeps, board: RaceBoard): Promise<Outcome> {
  try {
    const start = await deps.start(board.date);
    setup(store, board, start, null);
    store.flush();
    return { ok: true, message: t('msg.raceGo') };
  } catch (error) {
    return fail(error);
  }
}

/**
 * The move log as it is sent: every dragon on the finished board is in it. The last dragon's move can reach the log just
 * after the finish is noticed (both react to the same move), and a log missing a row is refused by the server.
 */
export function completeLog(log: [number, number, string][], play: Play, at: number): [number, number, string][] {
  const { n } = play.puzzle;
  const logged = new Set(log.filter((e) => e[2] === 'd').map((e) => e[1]));
  const last = log.reduce((latest, e) => Math.max(latest, e[0]), 0);
  const missing = raceDragons(play).flatMap((col, row) => (col >= 0 && !logged.has(row * n + col) ? [row * n + col] : []));
  return [...log, ...missing.map((cell): [number, number, string] => [Math.max(last, at), cell, 'd'])];
}

/**
 * The move log to carry on with: a new race starts empty; a resumed race carries on with the log saved with it, so its
 * result can still be checked and ranked. A race saved without a log (by an older app) goes on without one.
 */
function savedLog(stored: SavedRace | null): { log: [number, number, 'd' | 'h'][]; logOk: boolean } {
  if (stored === null) return { log: [], logOk: true };
  const raw = stored.log;
  if (!Array.isArray(raw)) return { log: [], logOk: false };
  const log = raw.filter((e): e is [number, number, 'd' | 'h'] =>
    Array.isArray(e) && e.length === 3 && Number.isInteger(e[0]) && Number.isInteger(e[1]) && (e[2] === 'd' || e[2] === 'h'));
  return log.length === raw.length ? { log, logOk: true } : { log: [], logOk: false };
}

/** Sends the finish. Repeating it returns the saved result, so it is retried (2 s, 4 s, 8 s) until it lands. */
export async function submitRace(store: GameStore, deps: RaceDeps): Promise<Outcome> {
  const play = store.play.peek();
  const race = store.race.peek();
  if (!play || !race || raceSending.peek()) return { ok: false, message: '' };
  raceSending.value = true;
  // The server refuses a log longer than MAX_LOG_ENTRIES (dozens of restarts): such a race goes without one, like a
  // resumed race, and the numbers reported here stand, rather than a finished race that can never be sent.
  const log = race.logOk && race.log.length > 0 ? completeLog(race.log, play, Math.max(0, deps.now() + race.serverOffset - race.startedAt)) : [];
  const body = { date: race.date, startToken: race.token, dragons: raceDragons(play), hints: play.hintsUsed, mistakes: race.mistakes + (play.wrongs ?? 0), ...(log.length > 0 && log.length <= MAX_LOG_ENTRIES ? { log } : {}) };
  const same = (): boolean => store.race.peek()?.date === race.date;
  try {
    const result = await withRetry(() => deps.submit(body), { sleep: deps.sleep, keepGoing: same });
    return keep(store, race.date, result);
  } catch (error) {
    const e = error as ErrorLike;
    if (e.status === 409 && (e.body as { accepted?: boolean } | undefined)?.accepted) return keep(store, race.date, e.body as DailyResult);
    // The finished board stays in the save (a reload offers the send again), and the Play screen offers Retry.
    if (same()) {
      store.flush();
      raceSendFailure.value = sendFailure(e);
      raceSendFailed.value = true;
    }
    return fail(error);
  } finally {
    raceSending.value = false;
  }
}

/**
 * Remembers the result: shown on the Daily screen, and the race is marked done so it cannot be started again. The day
 * counts toward the daily streak (and so the calendar and the streak badges), once per UTC day; a result that could not
 * be sent at first counts when it lands.
 */
function keep(store: GameStore, date: string, result: DailyResult): Outcome {
  raceResult.value = { date, elapsedMs: result.elapsedMs, penaltyMs: result.penaltyMs || 0, adjustedMs: result.adjustedMs || result.elapsedMs, rank: result.rank, total: result.total, streak: result.streak, flagged: Boolean(result.flagged) };
  raceSendFailed.value = false;
  afterRace(result, date);
  store.updateSave((s) => recordRaceDay({ ...s, raceResult: { ...raceResult.value }, race: { ...s.race, [date]: { done: true } } }, date, Number(result.streak) || 0));
  return { ok: true, message: '' };
}

/** The race left to carry on (today's, or one from before midnight UTC): carry on where it was. Returns whether it was resumed. */
export async function resumeRace(store: GameStore, deps: RaceDeps): Promise<boolean> {
  const date = waitingRaceDate(store.save.peek(), deps.now());
  const stored = date === null ? undefined : store.save.peek().race[date];
  if (date === null || !stored) return false;
  try {
    // An older server answers a date it does not know with today's board; the date check below then declines the resume.
    const board = await fetchBoard(deps, date === todayUTC() ? undefined : date);
    if (board.date !== date) return false;
    // The same start time comes back with a fresh token, so a resumed race can still be submitted.
    const start = await deps.start(date);
    setup(store, board, start, stored);
    const play = store.play.peek();
    if (play && raceDragons(play).every((c) => c >= 0)) void submitRace(store, deps);
    return true;
  } catch {
    return false;
  }
}

/** Sends the finish as soon as the last dragon lands. Returns the stop function. */
export function watchRaceWin(store: GameStore, deps: RaceDeps, effect: (fn: () => void) => () => void): () => void {
  return effect(() => {
    const play = store.play.value;
    if (store.mode.value === 'race' && play?.done && store.race.value) void submitRace(store, deps);
  });
}

/** Where the app hears that the connection is back, or that it is on screen again. */
export interface ResendTriggers {
  onOnline: (fn: () => void) => () => void;
  onResume: (fn: () => void) => () => void;
}

/** Sends a finish that failed again when the connection comes back or the app returns; one send at a time. Returns the stop function. */
export function watchRaceResend(store: GameStore, deps: RaceDeps, on: ResendTriggers): () => void {
  const again = (): void => {
    if (raceSendFailed.peek() && raceSendFailure.peek().canRetry && !raceSending.peek() && store.race.peek() && store.play.peek()?.done) void submitRace(store, deps);
  };
  const offOnline = on.onOnline(again);
  const offResume = on.onResume(again);
  return () => (offOnline(), offResume());
}

/** Writes down every dragon tried and every hint taken, with the time since the start, for the result. */
export function watchRaceLog(store: GameStore, deps: Pick<RaceDeps, 'now'>, effect: (fn: () => void) => () => void): () => void {
  const stamp = (race: { startedAt: number; serverOffset: number }): number => Math.max(0, deps.now() + race.serverOffset - race.startedAt);
  let lastHint: unknown = null;
  const stopMoves = effect(() => {
    const batch = store.events.value;
    const race = store.race.peek();
    if (!race || store.mode.peek() !== 'race') return;
    for (const e of batch.items) if (e.type === 'placed' || e.type === 'wrong') race.log.push([stamp(race), e.index, 'd']);
  });
  const stopHints = effect(() => {
    const hint = store.hint.value;
    const race = store.race.peek();
    if (!hint || hint === lastHint || !race || store.mode.peek() !== 'race') return void (lastHint = hint ?? lastHint);
    lastHint = hint;
    race.log.push([stamp(race), hint.cells[0] ?? -1, 'h']);
  });
  return () => (stopMoves(), stopHints());
}
