// Badges: 12 badges derived from the saved progress. Pure. A player who already has progress gets theirs
// at once, because every rule reads the save. `extras.badges` records the day each was first seen,
// so a badge once earned is never lost (for example after a level is replayed worse).
import { GRADED_UNTIL } from './levels';
import { tierProgress, TIERS } from './tiers';

export interface Badge {
  id: string;
  group: 'levels' | 'tier' | 'daily' | 'flames';
}

/** The badge table, in display order. Wording lives in the strings table, keyed `badge.<id>`. */
export const BADGES: readonly Badge[] = [
  { id: 'first-level', group: 'levels' },
  { id: 'levels-10', group: 'levels' },
  { id: 'levels-50', group: 'levels' },
  { id: 'levels-250', group: 'levels' },
  { id: 'tier-5', group: 'tier' },
  { id: 'tier-6', group: 'tier' },
  { id: 'tier-7', group: 'tier' },
  { id: 'tier-8', group: 'tier' },
  { id: 'tier-9', group: 'tier' },
  { id: 'daily-7', group: 'daily' },
  { id: 'daily-30', group: 'daily' },
  { id: 'flames-10-row', group: 'flames' },
];

type SavedLevel = { done?: unknown; stars?: unknown } | null | undefined;

/** The part of the save that badges read. */
export interface BadgeSave {
  levels?: Record<string, SavedLevel>;
  streak?: number;
  stats?: { bestStreak?: number };
}

/** The part of the extras that badges read: first-earned day per badge. */
export interface BadgeExtras {
  badges?: Record<string, string>;
}

const isDone = (e: SavedLevel): boolean => Boolean(e && e.done);

function doneCount(save: BadgeSave): number {
  return Object.values(save.levels ?? {}).filter(isDone).length;
}

/** Every level in [from, to] is done. */
function rangeDone(save: BadgeSave, from: number, to: number): boolean {
  for (let level = from; level <= to; level++) if (!isDone(save.levels?.[level])) return false;
  return true;
}

/** Ten consecutive levels, all finished with three flames. */
function tenFlamesInARow(save: BadgeSave): boolean {
  let run = 0;
  const top = Math.max(0, ...Object.keys(save.levels ?? {}).map(Number).filter(Number.isFinite));
  for (let level = 1; level <= top; level++) {
    const e = save.levels?.[level];
    run = isDone(e) && Number(e?.stars) >= 3 ? run + 1 : 0;
    if (run >= 10) return true;
  }
  return false;
}

function tierDone(save: BadgeSave, size: number): boolean {
  const tier = TIERS.find((t) => t.size === size);
  if (!tier) return false;
  // The endless 9x9 tier counts as finished at the end of the graded range (level 250).
  if (tier.last === null) return rangeDone(save, tier.first, GRADED_UNTIL);
  return tierProgress(tier, save.levels).complete;
}

const RULES: Record<string, (save: BadgeSave) => boolean> = {
  'first-level': (s) => doneCount(s) >= 1,
  'levels-10': (s) => doneCount(s) >= 10,
  'levels-50': (s) => doneCount(s) >= 50,
  'levels-250': (s) => doneCount(s) >= 250,
  'tier-5': (s) => tierDone(s, 5),
  'tier-6': (s) => tierDone(s, 6),
  'tier-7': (s) => tierDone(s, 7),
  'tier-8': (s) => tierDone(s, 8),
  'tier-9': (s) => tierDone(s, 9),
  'daily-7': (s) => Math.max(s.streak ?? 0, s.stats?.bestStreak ?? 0) >= 7,
  'daily-30': (s) => Math.max(s.streak ?? 0, s.stats?.bestStreak ?? 0) >= 30,
  'flames-10-row': tenFlamesInARow,
};

/** Badge ids the player has: whatever the save proves now, plus any recorded earlier. In table order. */
export function earned(save: BadgeSave, extras: BadgeExtras = {}): string[] {
  const recorded = extras.badges ?? {};
  return BADGES.filter((b) => b.id in recorded || RULES[b.id]?.(save) === true).map((b) => b.id);
}

/** Badges the save proves that are not yet recorded (for a one-time cheer). */
export function newlyEarned(save: BadgeSave, extras: BadgeExtras = {}): string[] {
  const recorded = extras.badges ?? {};
  return BADGES.filter((b) => !(b.id in recorded) && RULES[b.id]?.(save) === true).map((b) => b.id);
}

/** A new badges record with the given ids stamped with `today` (existing stamps are kept). */
export function recordBadges(extras: BadgeExtras, ids: string[], today: string): Record<string, string> {
  const out = { ...(extras.badges ?? {}) };
  for (const id of ids) if (!(id in out)) out[id] = today;
  return out;
}
