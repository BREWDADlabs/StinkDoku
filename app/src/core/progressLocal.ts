// Mapping between the device save and the sync blob.
// Pure. The merge rules and blob shape are in progress.ts.
import {
  CAMPAIGN_VERSION,
  SETTING_KEYS,
  STAT_SUM_KEYS,
  defaultStats,
  nonNegativeInt,
  normalizeProgress,
  rec,
  type LevelBlob,
  type LocalData,
  type LocalSettings,
  type ProgressBlob,
  type Rec,
  type Stats,
} from './progress';

/** The device save mapped to the sync blob. Only done levels sync. */
export function progressFromLocal(data: unknown, settings: unknown, now = 0): ProgressBlob {
  const src = rec(data);
  const levels: Record<string, unknown> = {};
  for (const [rawLevel, raw] of Object.entries(rec(src.levels))) {
    const level = Number(rawLevel);
    const entry = rec(raw);
    if (!raw || !entry.done || !Number.isInteger(level) || level < 1) continue;
    levels[level] = {
      stars: Math.min(3, nonNegativeInt(entry.stars) || 1),
      seconds: Number.isFinite(entry.seconds) ? Math.max(0, Math.floor(entry.seconds as number)) : null,
    };
  }
  return normalizeProgress({
    c: src.campaignVersion,
    r: nonNegativeInt(src.progressReset),
    unlocked: src.unlocked,
    levels,
    stats: src.stats,
    settings,
    settingsUpdatedAt: rec(settings).settingsUpdatedAt,
    updatedAt: now,
  });
}

/**
 * What a device sends on each sync: monotonic fields and cumulative stats as a DELTA since `baseline`
 * (so retries never double-count). Levels the server already has at least as good are left out.
 */
export function syncPayload(
  data: unknown,
  settings: unknown,
  baseline: unknown,
  now = 0,
  knownLevels: Record<string, Partial<LevelBlob>> | null = null,
): ProgressBlob {
  const current = progressFromLocal(data, settings, now);
  if (knownLevels && typeof knownLevels === 'object') {
    for (const [level, mine] of Object.entries(current.levels)) {
      const known = knownLevels[level];
      if (!known || (known.stars as number) < mine.stars) continue;
      if (mine.seconds != null && (known.seconds == null || known.seconds > mine.seconds)) continue;
      delete current.levels[level];
    }
  }
  const base = normalizeProgress(baseline || {});
  const stats = defaultStats();
  for (const key of STAT_SUM_KEYS) stats[key] = Math.max(0, current.stats[key] - base.stats[key]);
  stats.bestStreak = current.stats.bestStreak;
  return { ...current, stats };
}

function applyReset(data: LocalData, server: ProgressBlob): boolean {
  if (server.r == null || server.r <= nonNegativeInt(data.progressReset)) return false;
  data.levels = {};
  data.unlocked = 1;
  data.stats = defaultStats();
  data.daily = {};
  data.streak = 0;
  data.lastDaily = '';
  data.race = {};
  data.raceResult = null;
  data.progressReset = server.r;
  return true;
}

function applyLevels(data: LocalData, server: ProgressBlob): boolean {
  let changed = false;
  if (!data.levels || typeof data.levels !== 'object') data.levels = {};
  for (const [key, entry] of Object.entries(server.levels)) {
    const level = Number(key);
    const mine = data.levels[level];
    const haveMine = Boolean(mine && mine.done);
    const stars = Math.max(haveMine ? mine?.stars || 0 : 0, entry.stars);
    let seconds = entry.seconds;
    if (haveMine && mine && Number.isFinite(mine.seconds)) {
      seconds = entry.seconds != null ? Math.min(mine.seconds as number, entry.seconds) : (mine.seconds as number);
    }
    if (!haveMine || stars !== (mine?.stars || 0) || seconds !== mine?.seconds) {
      data.levels[level] = { done: true, stars, seconds };
      changed = true;
    }
  }
  return changed;
}

/**
 * Folds a server blob back into the device `data` and `settings`. Returns true when something changed.
 * `sentStats` is the `data.stats` snapshot taken when the request was sent: a game finished while the
 * request was in flight is kept locally and sent on the next sync.
 */
export function applyServerProgress(
  data: LocalData,
  settings: LocalSettings,
  blob: unknown,
  sentStats: Partial<Stats> | null = null,
): boolean {
  const server = normalizeProgress(blob);
  // An older campaign on the server must not restore unlocks/levels into the current campaign: its level numbers mean other boards.
  if (server.c < CAMPAIGN_VERSION) {
    server.levels = {};
    server.unlocked = 1;
  }
  let changed = false;
  if (applyReset(data, server)) {
    sentStats = null;
    changed = true;
  }
  const unlocked = Math.max(nonNegativeInt(data.unlocked) || 1, server.unlocked);
  if (unlocked !== data.unlocked) {
    data.unlocked = unlocked;
    changed = true;
  }
  if (applyLevels(data, server)) changed = true;

  const nextStats: Stats = { ...server.stats };
  if (sentStats && data.stats && typeof data.stats === 'object') {
    for (const key of STAT_SUM_KEYS) {
      nextStats[key] += Math.max(0, nonNegativeInt(data.stats[key]) - nonNegativeInt(sentStats[key]));
    }
    nextStats.bestStreak = Math.max(nextStats.bestStreak, nonNegativeInt(data.stats.bestStreak));
  }
  if (JSON.stringify(data.stats || {}) !== JSON.stringify(nextStats)) {
    data.stats = nextStats;
    changed = true;
  }

  if (server.settingsUpdatedAt >= (settings.settingsUpdatedAt || 0)) {
    for (const key of SETTING_KEYS) {
      if (settings[key] !== server.settings[key]) {
        (settings as Rec)[key] = server.settings[key];
        changed = true;
      }
    }
    settings.settingsUpdatedAt = server.settingsUpdatedAt;
  }
  data.progressUpdatedAt = server.updatedAt;
  data.syncedStats = { ...server.stats };
  return changed;
}
