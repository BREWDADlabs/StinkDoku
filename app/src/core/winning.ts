// Recording a win: flames from puffs and hints, the best flames and fastest time per level, the unlock of the next
// level and stats. A practice win (mode 'daily') records nothing. The daily streak counts a finished Daily Race
// (recordRaceDay), once per UTC day. Pure.
import { parSeconds, underPar } from './par';
import type { Stats } from './progress';

/** 3 flames: all three puffs left and no hints; 2: at least two puffs and at most one hint; otherwise 1. */
export function starsFor(puffs: number, hintsUsed: number): number {
  return puffs === 3 && hintsUsed === 0 ? 3 : puffs >= 2 && hintsUsed <= 1 ? 2 : 1;
}

/** The part of the campaign save that a win changes (SaveV2 in platform/saveTypes satisfies this). */
export interface WinSave {
  unlocked: number;
  levels: Record<string, { done?: boolean; stars?: number; seconds?: number | null }>;
  daily: Record<string, { done?: boolean; stars?: number; seconds?: number | null }>;
  streak: number;
  lastDaily: string;
  stats: Stats;
}

export interface WinInput {
  mode: 'campaign' | 'daily';
  level: number | null;
  date: string | null;
  puffs: number;
  hintsUsed: number;
  /** Whole seconds on the clock. */
  seconds: number;
  /** Board size, for the par line. */
  n: number;
  /** Relaxed play: the win earns one flame at most. */
  relaxed?: boolean;
}

export interface WinResult {
  stars: number;
  seconds: number;
  /** Best flames on this level or day, including this win. */
  bestStars: number;
  /** Fastest time on this level or day, including this win. */
  bestSeconds: number;
  /** The time to beat before this win (null the first time). */
  previousBestSeconds: number | null;
  firstTime: boolean;
  newBestTime: boolean;
  par: number | null;
  underPar: boolean;
  /** False for a practice win and for a tester jump above the unlocked level (such plays are never recorded). */
  recorded: boolean;
}

function dayBefore(date: string): string {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The new save and the result to show. A replay never lowers the saved flames or slows the saved time.
 * A practice win (mode 'daily') leaves the save as it is: no stats, no calendar day, no streak.
 */
export function recordWin<S extends WinSave>(save: S, w: WinInput): { save: S; result: WinResult } {
  const stars = w.relaxed ? Math.min(1, starsFor(w.puffs, w.hintsUsed)) : starsFor(w.puffs, w.hintsUsed);
  const practice = w.mode === 'daily';
  const key = practice || w.level === null ? null : String(w.level);
  const old = key === null ? undefined : save.levels[key];
  const had = Boolean(old?.done);
  const bestStars = had ? Math.max(old?.stars || 0, stars) : stars;
  const oldSeconds = had ? (old?.seconds ?? null) : null;
  const bestSeconds = had ? Math.min(old?.seconds || w.seconds, w.seconds) : w.seconds;
  const testPlay = w.mode === 'campaign' && w.level !== null && w.level > save.unlocked;
  const base = {
    stars,
    seconds: w.seconds,
    bestStars,
    bestSeconds,
    previousBestSeconds: oldSeconds,
    firstTime: !had,
    newBestTime: had && oldSeconds !== null && w.seconds < oldSeconds,
    par: parSeconds(w.n),
    underPar: underPar(w.seconds, w.n),
    recorded: !testPlay && !practice,
  };
  if (testPlay || key === null) return { save, result: base };
  const next: S = { ...save, stats: { ...save.stats }, levels: { ...save.levels } };
  next.stats.games = (next.stats.games || 0) + 1;
  next.stats.stars = (next.stats.stars || 0) + stars;
  next.stats.totalTime = (next.stats.totalTime || 0) + w.seconds;
  next.levels[key] = { done: true, stars: bestStars, seconds: bestSeconds };
  next.unlocked = Math.max(next.unlocked, Number(key) + 1);
  return { save: next, result: base };
}

/**
 * The save after a Daily Race result for `date` (the race's UTC day) was accepted. Counts once per day: a day already
 * counted, or a day older than the last counted one (a result sent late), returns the same save. The day after the
 * last counted day adds one, a gap starts again at 1; the server's own streak, when it is higher, is the count (it knows races on other devices). A streak an older app built on practice days carries on the same way.
 */
export function recordRaceDay<S extends WinSave>(save: S, date: string, serverStreak = 0): S {
  if (save.lastDaily && date < save.lastDaily) return save;
  // The same day again: only the server's count can add (a day raced on another linked device).
  if (save.lastDaily === date) return serverStreak > (save.streak || 0) ? { ...save, streak: serverStreak, stats: { ...save.stats, bestStreak: Math.max(save.stats.bestStreak || 0, serverStreak) } } : save;
  // The server counts the days this player raced on every device; this device may have missed some. Never lower a count.
  const streak = Math.max(save.lastDaily === dayBefore(date) ? (save.streak || 0) + 1 : 1, serverStreak);
  return { ...save, streak, lastDaily: date, stats: { ...save.stats, bestStreak: Math.max(save.stats.bestStreak || 0, streak) } };
}
