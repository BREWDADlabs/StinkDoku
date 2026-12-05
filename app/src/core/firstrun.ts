// First-screen decision. Pure helpers, no DOM, no network.
// A brand-new install opens straight into the learn-by-playing flow. Anyone who has played before must never
// see it, so "has this device been used?" is answered broadly: ANY trace of earlier play counts, not just the
// campaign. Partial data loss is the case this guards (a player who cleared one key, restored only some keys,
// or linked a device and never won a level). Reads storage through a caller-supplied `read(key)` that returns
// the stored string or null, so it is unit-tested with plain objects.

// Keys owned by the storage adapter, each one a different kind of evidence of earlier play.
export const KEY_SAVE = 'stinky-dragons-v2'; // campaign progress, stats, daily + race history
export const KEY_SETTINGS = 'stinky-dragons-settings-v2'; // only written once a setting changed or a sync landed
export const KEY_SEEN_HOW = 'stinky-seen-how'; // set on the first launch, when the walkthrough is offered
export const KEY_SYNCED = 'stinky-synced'; // this device was linked / signed in for sync
export const KEY_DEVICE = 'stinky-dragons-device-v1'; // online device credential
export const KEY_SUDOKU = 'stinky-sudoku-v1'; // Daily Sudoku saves and times left by earlier versions of the app
export const KEY_SUDOKU_TESTING = 'stinky-sudoku-testing'; // Daily Sudoku tester switch left by earlier versions of the app

export type Reader = (key: string) => string | null | undefined;

const nonEmpty = (raw: unknown): raw is string => typeof raw === 'string' && raw.trim() !== '';

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined; // present but unreadable
  }
}

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => x !== null && typeof x === 'object' && !Array.isArray(x);
const hasEntries = (x: unknown): boolean => isObject(x) && Object.keys(x).length > 0;
const positive = (x: unknown): boolean => Number.isFinite(Number(x)) && Number(x) > 0;

/**
 * True when a saved campaign blob shows that someone played. A fresh install ALSO writes this key on its first
 * launch (the one-time campaign-version stamp), so existence alone proves nothing: the content has to.
 */
export function saveShowsPlay(raw: unknown): boolean {
  if (!nonEmpty(raw)) return false;
  const data = parse(raw);
  if (data === undefined) return true; // unreadable but non-empty: something was there, so never treat it as new
  if (!isObject(data)) return false;
  if (positive(data.unlocked) && Number(data.unlocked) > 1) return true;
  if (hasEntries(data.levels)) return true; // finished OR in-progress boards
  if (hasEntries(data.daily)) return true; // daily history
  if (hasEntries(data.race)) return true; // daily race history
  if (data.raceResult) return true;
  if (positive(data.streak) || nonEmpty(data.lastDaily)) return true;
  for (const stats of [data.stats, data.syncedStats]) {
    if (isObject(stats) && Object.values(stats).some(positive)) return true; // stars, wins, games, time, streak
  }
  if (positive(data.progressUpdatedAt)) return true; // a server blob was merged in
  return false;
}

/** Daily Sudoku saves from an earlier version of the app: any saved date at all counts as earlier play. */
function sudokuShowsPlay(raw: unknown): boolean {
  if (!nonEmpty(raw)) return false;
  const saves = parse(raw);
  if (saves === undefined) return true;
  return hasEntries(saves);
}

/** Why this device counts as used, or null when it looks brand new. Names are for tests and notes. */
export function progressReason(read: Reader): string | null {
  const get = (key: string): string | null => {
    try {
      const value = read(key);
      return value === undefined ? null : value;
    } catch {
      return null;
    }
  };
  if (nonEmpty(get(KEY_SEEN_HOW))) return 'seen-walkthrough';
  if (nonEmpty(get(KEY_SYNCED))) return 'synced';
  if (nonEmpty(get(KEY_DEVICE))) return 'device-account'; // any credential, even one that no longer parses
  if (saveShowsPlay(get(KEY_SAVE))) return 'campaign-or-stats';
  if (sudokuShowsPlay(get(KEY_SUDOKU))) return 'sudoku';
  if (nonEmpty(get(KEY_SUDOKU_TESTING))) return 'sudoku-tester';
  const settings = get(KEY_SETTINGS);
  if (nonEmpty(settings) && (parse(settings) === undefined || hasEntries(parse(settings)))) return 'settings';
  return null;
}

/** True when this device has any history of play (see progressReason). */
export function hasProgress(read: Reader): boolean {
  return progressReason(read) !== null;
}

/**
 * True while this device has never won a level: a first level that was started and not finished still counts. This is when
 * "Played before? Link a device" is offered, so a player moving to a new phone can always find it.
 */
export function noWinYet(save: { unlocked: number; levels: Record<string, { done?: boolean } | undefined> }): boolean {
  return save.unlocked <= 1 && !Object.values(save.levels).some((level) => level?.done);
}

/** True only on a truly fresh install: open the first-run flow, with a quiet "Played before?" link. */
export function needsFirstRun(read: Reader): boolean {
  return !hasProgress(read);
}

/**
 * After a returning player links a device (or signs in) from the first screen, the merged progress may be far
 * past level 1. Returns the level to open, or null to leave the board alone. `current` is the board on screen;
 * it is only swapped when it is the untouched campaign level the app opened on, never a board the player started.
 */
export function levelAfterLink(
  current: { mode: string; level: number } | null | undefined,
  unlocked: unknown,
  boardTouched: boolean,
): number | null {
  const target = Math.floor(Number(unlocked));
  if (!current || current.mode !== 'campaign' || boardTouched) return null;
  if (!Number.isFinite(target) || target <= Number(current.level)) return null;
  return target;
}
