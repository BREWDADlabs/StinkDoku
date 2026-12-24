// The released clients' own sync code, bundled unchanged from app/src/core/progress.ts, progressExtras.ts and progressLocal.ts
// of the tags v1.0.1-53 and v1.0.3-56 (git blobs 2b908755, 8b9c0d7c and 5bf1b4fe, identical in both tags).
// It is used only to build the request bodies an old app sends. Do not edit; rebuild with esbuild from the tag if needed.
// app/src/core/progressExtras.ts
var COUNT_LEN = 10;
var ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;
var MAX_SCENES = 400;
var MAX_LESSONS = 64;
var MAX_BADGES = 200;
var rec = (x) => x && typeof x === "object" && !Array.isArray(x) ? x : {};
var int = (v) => Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
var validId = (id) => typeof id === "string" && ID_RE.test(id);
var dateText = (v) => typeof v === "string" && v.length > 0 && v.length <= 32 ? v : null;
function normalizeCounts(input) {
  const out = Array(COUNT_LEN).fill(0);
  if (Array.isArray(input)) for (let i = 0; i < COUNT_LEN; i++) out[i] = int(input[i]);
  return out;
}
function defaultExtras() {
  return { scenes: {}, lessons: [], badges: {}, counts: Array(COUNT_LEN).fill(0), prefs: { leftHanded: false, relaxed: false }, prefsUpdatedAt: 0 };
}
function normalizeExtras(input) {
  const src = rec(input);
  const out = defaultExtras();
  const scenes = rec(src.scenes);
  for (const id of Object.keys(scenes).filter(validId).sort().slice(0, MAX_SCENES)) {
    const e = rec(scenes[id]);
    const first = dateText(e.first);
    if (first === null) continue;
    out.scenes[id] = { first, level: Number.isInteger(e.level) && e.level >= 0 ? e.level : null };
  }
  if (Array.isArray(src.lessons)) out.lessons = [...new Set(src.lessons.filter(validId))].sort().slice(0, MAX_LESSONS);
  const badges = rec(src.badges);
  for (const id of Object.keys(badges).filter(validId).sort().slice(0, MAX_BADGES)) {
    const day = dateText(badges[id]);
    if (day !== null) out.badges[id] = day;
  }
  out.counts = normalizeCounts(src.counts);
  const prefs = rec(src.prefs);
  out.prefs = { leftHanded: Boolean(prefs.leftHanded), relaxed: Boolean(prefs.relaxed) };
  out.prefsUpdatedAt = int(src.prefsUpdatedAt);
  return out;
}
function isEmptyExtras(x) {
  return Object.keys(x.scenes).length === 0 && x.lessons.length === 0 && Object.keys(x.badges).length === 0 && x.counts.every((n) => n === 0) && !x.prefs.leftHanded && !x.prefs.relaxed && x.prefsUpdatedAt === 0;
}

// app/src/core/progress.ts
var PROGRESS_VERSION = 1;
var STAT_SUM_KEYS = ["games", "stars", "totalTime", "wins"];
var STAT_KEYS = ["games", "stars", "bestStreak", "totalTime", "wins"];
var BOOLEAN_SETTING_KEYS = ["sound", "haptics", "autoShade", "patterns"];
var THEMES = ["light", "dark", "system"];
var rec2 = (x) => x && typeof x === "object" ? x : {};
function defaultSettings() {
  return { sound: true, haptics: true, autoShade: true, patterns: false, theme: "system" };
}
function defaultStats() {
  return { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
}
function nonNegativeInt(value) {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}
function pickSettings(input) {
  const src = rec2(input);
  const out = defaultSettings();
  for (const key of BOOLEAN_SETTING_KEYS) if (key in src) out[key] = Boolean(src[key]);
  if (THEMES.includes(src.theme)) out.theme = src.theme;
  else if (src.theme === void 0 && "dark" in src) out.theme = src.dark ? "dark" : "system";
  return out;
}
function normalizeProgress(input) {
  const src = rec2(input);
  const stats = defaultStats();
  const statsSrc = rec2(src.stats);
  for (const key of STAT_KEYS) stats[key] = nonNegativeInt(statsSrc[key]);
  const levels = {};
  for (const [rawLevel, raw] of Object.entries(rec2(src.levels))) {
    const level = Number(rawLevel);
    if (!Number.isInteger(level) || level < 1 || !raw || typeof raw !== "object") continue;
    const entry = raw;
    const stars = Math.min(3, nonNegativeInt(entry.stars));
    if (stars <= 0) continue;
    const seconds = Number.isFinite(entry.seconds) ? Math.max(0, Math.floor(entry.seconds)) : null;
    levels[level] = { stars, seconds };
  }
  const out = {
    v: PROGRESS_VERSION,
    c: nonNegativeInt(src.c),
    r: src.r == null ? null : nonNegativeInt(src.r),
    unlocked: Math.max(1, nonNegativeInt(src.unlocked) || 1),
    levels,
    stats,
    settings: pickSettings(src.settings),
    settingsUpdatedAt: nonNegativeInt(src.settingsUpdatedAt),
    updatedAt: nonNegativeInt(src.updatedAt)
  };
  const extras = normalizeExtras(src.extras);
  if (!isEmptyExtras(extras)) out.extras = extras;
  return out;
}

// app/src/core/progressLocal.ts
function progressFromLocal(data, settings, now = 0, extras = null) {
  const src = rec2(data);
  const levels = {};
  for (const [rawLevel, raw] of Object.entries(rec2(src.levels))) {
    const level = Number(rawLevel);
    const entry = rec2(raw);
    if (!raw || !entry.done || !Number.isInteger(level) || level < 1) continue;
    levels[level] = {
      stars: Math.min(3, nonNegativeInt(entry.stars) || 1),
      seconds: Number.isFinite(entry.seconds) ? Math.max(0, Math.floor(entry.seconds)) : null
    };
  }
  return normalizeProgress({
    c: src.campaignVersion,
    r: nonNegativeInt(src.progressReset),
    unlocked: src.unlocked,
    levels,
    stats: src.stats,
    settings,
    settingsUpdatedAt: rec2(settings).settingsUpdatedAt,
    updatedAt: now,
    extras: extras ? {
      scenes: extras.scenes,
      lessons: extras.lessons,
      badges: extras.badges,
      counts: extras.dragonCounts,
      prefs: { leftHanded: rec2(extras.prefs).leftHanded, relaxed: rec2(extras.prefs).relaxed },
      prefsUpdatedAt: extras.prefsUpdatedAt
    } : void 0
  });
}
function syncPayload(data, settings, baseline, now = 0, knownLevels = null, extras = null) {
  const current = progressFromLocal(data, settings, now, extras);
  if (knownLevels && typeof knownLevels === "object") {
    for (const [level, mine] of Object.entries(current.levels)) {
      const known = knownLevels[level];
      if (!known || known.stars < mine.stars) continue;
      if (mine.seconds != null && (known.seconds == null || known.seconds > mine.seconds)) continue;
      delete current.levels[level];
    }
  }
  const base = normalizeProgress(baseline || {});
  const stats = defaultStats();
  for (const key of STAT_SUM_KEYS) stats[key] = Math.max(0, current.stats[key] - base.stats[key]);
  stats.bestStreak = current.stats.bestStreak;
  const out = { ...current, stats };
  if (out.extras) {
    const sent = normalizeCounts(extras?.syncedCounts);
    out.extras = { ...out.extras, counts: out.extras.counts.map((n, i) => Math.max(0, n - sent[i])) };
    if (isEmptyExtras(out.extras)) delete out.extras;
  }
  return out;
}
export {
  progressFromLocal,
  syncPayload
};
