// Campaign-progress sync and merge rules.
// Pure: no DOM, no network. The same rules apply wherever progress is combined, so the server (its copy is
// src/shared/progress.js) and every device agree. Merge rules: unlocked = the higher; levels = best stars and fastest seconds;
// stats = games/stars/totalTime/wins summed, bestStreak max; settings = last write wins; the reset
// mark `r` drops the levels, unlock and stats of a blob saved before a reset.
// PROGRESS_VERSION and CAMPAIGN_VERSION must never change here: changing either wipes saved campaigns.

import { clearedExtras, isEmptyExtras, mergeExtras, normalizeExtras, type ExtrasBlob } from './progressExtras';

export const PROGRESS_VERSION = 1;
export const CAMPAIGN_VERSION = 3;

export const STAT_SUM_KEYS = ['games', 'stars', 'totalTime', 'wins'] as const;
const STAT_KEYS = ['games', 'stars', 'bestStreak', 'totalTime', 'wins'] as const;
export const SETTING_KEYS = ['sound', 'haptics', 'autoShade', 'patterns', 'theme'] as const;
const BOOLEAN_SETTING_KEYS = ['sound', 'haptics', 'autoShade', 'patterns'] as const;
export const THEMES = ['light', 'dark', 'system'] as const;

export interface Stats {
  games: number;
  stars: number;
  bestStreak: number;
  totalTime: number;
  wins: number;
}

export interface SettingsBlob {
  sound: boolean;
  haptics: boolean;
  autoShade: boolean;
  patterns: boolean;
  theme: string;
}

export interface LevelBlob {
  stars: number;
  seconds: number | null;
}

export interface ProgressBlob {
  v: number;
  c: number;
  r: number | null;
  unlocked: number;
  levels: Record<string, LevelBlob>;
  stats: Stats;
  settings: SettingsBlob;
  settingsUpdatedAt: number;
  updatedAt: number;
  /** Scrapbook, lessons, badges, dragon counts and two layout preferences; left out when empty (progressExtras.ts). */
  extras?: ExtrasBlob;
}

/** A saved level on this device. Unknown fields are kept. */
export interface LocalLevel {
  done?: boolean;
  stars?: number;
  seconds?: number | null;
  [key: string]: unknown;
}

/** The device save. Only the fields progress code touches are typed; SaveV2 in platform/saveTypes is the full shape. */
export interface LocalData {
  levels?: Record<string, LocalLevel>;
  unlocked?: number;
  stats?: Partial<Stats>;
  daily?: Record<string, unknown>;
  streak?: number;
  lastDaily?: string;
  race?: Record<string, unknown>;
  raceResult?: unknown;
  progressReset?: number;
  progressUpdatedAt?: number;
  syncedStats?: Stats;
  campaignVersion?: number;
  [key: string]: unknown;
}

export interface LocalSettings {
  sound?: boolean;
  haptics?: boolean;
  autoShade?: boolean;
  patterns?: boolean;
  theme?: string;
  settingsUpdatedAt?: number;
  [key: string]: unknown;
}

export type Rec = Record<string, unknown>;
export const rec = (x: unknown): Rec => (x && typeof x === 'object' ? (x as Rec) : {});

/** One-time local reset when the saved campaign is older than CAMPAIGN_VERSION. Returns true when it reset. */
export function resetOldCampaign(data: LocalData | null | undefined): boolean {
  if (!data || typeof data !== 'object' || (Number(data.campaignVersion) || 0) >= CAMPAIGN_VERSION) return false;
  data.levels = {};
  data.unlocked = 1;
  data.campaignVersion = CAMPAIGN_VERSION;
  return true;
}

export function defaultSettings(): SettingsBlob {
  return { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system' };
}

export function defaultStats(): Stats {
  return { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
}

export function nonNegativeInt(value: unknown): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value as number)) : 0;
}

function pickSettings(input: unknown): SettingsBlob {
  const src = rec(input);
  const out = defaultSettings();
  for (const key of BOOLEAN_SETTING_KEYS) if (key in src) out[key] = Boolean(src[key]);
  if ((THEMES as readonly unknown[]).includes(src.theme)) out.theme = src.theme as string;
  // A save from before `theme` existed stores a boolean `dark` instead.
  else if (src.theme === undefined && 'dark' in src) out.theme = src.dark ? 'dark' : 'system';
  return out;
}

/** Coerces a possibly-malformed or partial blob into the clean canonical shape. */
export function normalizeProgress(input: unknown): ProgressBlob {
  const src = rec(input);
  const stats = defaultStats();
  const statsSrc = rec(src.stats);
  for (const key of STAT_KEYS) stats[key] = nonNegativeInt(statsSrc[key]);

  const levels: Record<string, LevelBlob> = {};
  for (const [rawLevel, raw] of Object.entries(rec(src.levels))) {
    const level = Number(rawLevel);
    if (!Number.isInteger(level) || level < 1 || !raw || typeof raw !== 'object') continue;
    const entry = raw as Rec;
    const stars = Math.min(3, nonNegativeInt(entry.stars));
    if (stars <= 0) continue; // only completed levels are synced
    const seconds = Number.isFinite(entry.seconds) ? Math.max(0, Math.floor(entry.seconds as number)) : null;
    levels[level] = { stars, seconds };
  }

  const out: ProgressBlob = {
    v: PROGRESS_VERSION,
    c: nonNegativeInt(src.c),
    r: src.r == null ? null : nonNegativeInt(src.r),
    unlocked: Math.max(1, nonNegativeInt(src.unlocked) || 1),
    levels,
    stats,
    settings: pickSettings(src.settings),
    settingsUpdatedAt: nonNegativeInt(src.settingsUpdatedAt),
    updatedAt: nonNegativeInt(src.updatedAt),
  };
  const extras = normalizeExtras(src.extras);
  if (!isEmptyExtras(extras)) out.extras = extras;
  return out;
}

function mergeLevels(A: ProgressBlob, B: ProgressBlob): Record<string, LevelBlob> {
  const levels: Record<string, LevelBlob> = {};
  const keys = new Set([...Object.keys(A.levels), ...Object.keys(B.levels)]);
  for (const key of keys) {
    const la = A.levels[key];
    const lb = B.levels[key];
    if (!la) {
      levels[key] = { ...(lb as LevelBlob) };
      continue;
    }
    if (!lb) {
      levels[key] = { ...la };
      continue;
    }
    const seconds =
      la.seconds != null && lb.seconds != null ? Math.min(la.seconds, lb.seconds) : la.seconds != null ? la.seconds : lb.seconds;
    levels[key] = { stars: Math.max(la.stars, lb.stars), seconds };
  }
  return levels;
}

/**
 * Combines two progress blobs. `{ reset: true }` is for a sync of one player's devices: the blob with
 * the older reset mark loses its levels, unlock and stats. Linking two different players must not pass it.
 */
export function mergeProgress(a: unknown, b: unknown, { reset = false }: { reset?: boolean } = {}): ProgressBlob {
  const A = normalizeProgress(a);
  const B = normalizeProgress(b);
  if (reset && A.r != null && B.r != null && A.r !== B.r) {
    const stale = A.r < B.r ? A : B;
    stale.levels = {};
    stale.unlocked = 1;
    stale.stats = defaultStats();
    if (stale.extras) stale.extras = clearedExtras(stale.extras);
  }
  const r = A.r == null ? B.r : B.r == null ? A.r : Math.max(A.r, B.r);
  // A blob from an older campaign contributes no levels/unlocked once a newer campaign is involved.
  const c = Math.max(A.c, B.c);
  if (A.c < c) {
    A.levels = {};
    A.unlocked = 1;
  }
  if (B.c < c) {
    B.levels = {};
    B.unlocked = 1;
  }
  const stats = defaultStats();
  for (const key of STAT_SUM_KEYS) stats[key] = A.stats[key] + B.stats[key];
  stats.bestStreak = Math.max(A.stats.bestStreak, B.stats.bestStreak);
  const settings = A.settingsUpdatedAt >= B.settingsUpdatedAt ? A.settings : B.settings;
  const out: ProgressBlob = {
    v: PROGRESS_VERSION,
    c,
    r,
    unlocked: Math.max(A.unlocked, B.unlocked),
    levels: mergeLevels(A, B),
    stats,
    settings: { ...settings },
    settingsUpdatedAt: Math.max(A.settingsUpdatedAt, B.settingsUpdatedAt),
    updatedAt: Math.max(A.updatedAt, B.updatedAt),
  };
  if (A.extras || B.extras) {
    const extras = mergeExtras(A.extras, B.extras);
    if (!isEmptyExtras(extras)) out.extras = extras;
  }
  return out;
}
