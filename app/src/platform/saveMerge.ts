// Combining a save with what another tab stored in the meantime, so a stale tab can never take progress away.
import type { SavedLevel, SaveV2 } from './saveTypes';

type Stats = SaveV2['stats'];

type Levels = Record<string, SavedLevel>;
const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const isRec = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/** The better of two results for one level: a finished one beats an unfinished one; more flames; the faster time. */
function betterLevel(mine: SavedLevel | undefined, theirs: SavedLevel | undefined): SavedLevel | undefined {
  if (!isRec(theirs)) return mine;
  if (!isRec(mine)) return theirs;
  if (Boolean(mine.done) !== Boolean(theirs.done)) return mine.done ? mine : theirs;
  if (!mine.done) return mine;
  const seconds = [num(mine.seconds), num(theirs.seconds)].filter((s) => s > 0);
  return { ...theirs, ...mine, stars: Math.max(num(mine.stars), num(theirs.stars)), seconds: seconds.length ? Math.min(...seconds) : 0 };
}

function mergeLevels(mine: Levels | undefined, theirs: Levels | undefined): Levels {
  const out: Levels = { ...(isRec(theirs) ? theirs : {}), ...(isRec(mine) ? mine : {}) };
  for (const key of Object.keys(out)) {
    const level = betterLevel(isRec(mine) ? mine[key] : undefined, isRec(theirs) ? theirs[key] : undefined);
    if (level) out[key] = level;
  }
  return out;
}

const STAT_KEYS: (keyof Stats)[] = ['games', 'stars', 'bestStreak', 'totalTime', 'wins'];
function mergeStats(mine: Stats | undefined, theirs: Stats | undefined): Stats {
  const out = { ...(isRec(theirs) ? theirs : {}), ...(isRec(mine) ? mine : {}) } as Stats;
  for (const k of STAT_KEYS) out[k] = Math.max(num(mine?.[k]), num(theirs?.[k]));
  return out;
}

/**
 * `next` is what this tab wants to write; `stored` is what is really stored, written by another tab since this one last
 * looked. Progress only grows in the result. A write that carries a newer progress-reset mark is the one case where
 * values fall on purpose, and it is left alone.
 */
export function mergeStale(next: SaveV2, stored: Partial<SaveV2>): SaveV2 {
  if (num(next.progressReset) > num(stored.progressReset)) return next;
  const out: SaveV2 = { ...next };
  out.unlocked = Math.max(num(next.unlocked), num(stored.unlocked));
  out.levels = mergeLevels(next.levels, stored.levels);
  out.daily = mergeLevels(next.daily, stored.daily);
  out.stats = mergeStats(next.stats, stored.stats);
  if (String(stored.lastDaily ?? '') > String(next.lastDaily ?? '')) {
    out.lastDaily = String(stored.lastDaily);
    out.streak = num(stored.streak);
  } else if (stored.lastDaily === next.lastDaily) out.streak = Math.max(num(next.streak), num(stored.streak));
  return out;
}
