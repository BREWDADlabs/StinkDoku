// Campaign-progress sync + merge rules.
//
// Pure module (no DOM, no network) shared by the game client and the Worker — the
// same rules apply wherever progress is combined, so the server and every device
// agree. The syncable blob is deliberately small:
//
//   { v, unlocked, levels:{[n]:{stars,seconds}}, stats, settings, settingsUpdatedAt, updatedAt, extras? }
//
// `extras` (optional, left out when empty) carries what the scrapbook, the lessons, the badges and the dragon counts hold, and
// the two layout preferences: scenes/lessons/badges are unions (the earlier first-seen date wins), counts are summed as deltas
// like stats, the preferences are last write wins by their own stamp. A blob without it (builds 50 to 52) is merged as before
// and never empties stored extras.
//
// Merge rules (the whole point of "nothing is lost"):
//   * unlocked      → the HIGHER unlocked level
//   * levels[n]     → the BEST stars, and the FASTEST seconds, per level
//   * stats         → games/stars/totalTime/wins are SUMMED, bestStreak is MAX
//   * settings      → last write wins (the newer settingsUpdatedAt)
//   * r (reset mark) → the time the server last reset this player's progress. In a sync,
//                     a blob with an OLDER mark was saved before that reset: its levels,
//                     unlock and stats are dropped, so "Reset progress" on one device is
//                     not undone by another device's next sync. `null` = a build from
//                     before reset marks; it is merged as before.
//
// `mergeProgress` is used two ways: to combine two INDEPENDENT players when devices
// are linked (their histories are disjoint, so summing stats is correct), and by the
// server to fold a device's DELTA (`syncPayload`) into the stored totals.

export const PROGRESS_VERSION = 1;

// Campaign generation. Each generation has its own level table (board sizes and difficulty ramp),
// so levels/unlocked saved under an older campaign are meaningless and are dropped:
// locally by resetOldCampaign() and in every merge/sync by the `c` field. Everything else (daily
// history and streak, stats, settings, nickname, friends) is kept.
export const CAMPAIGN_VERSION = 3;

/** One-time local reset when the saved campaign is older than CAMPAIGN_VERSION. Returns true when it reset. */
export function resetOldCampaign(data) {
  if (!data || typeof data !== 'object' || (Number(data.campaignVersion) || 0) >= CAMPAIGN_VERSION) return false;
  data.levels = {};
  data.unlocked = 1;
  data.campaignVersion = CAMPAIGN_VERSION;
  return true;
}

export const STAT_SUM_KEYS = ['games', 'stars', 'totalTime', 'wins'];
const STAT_KEYS = ['games', 'stars', 'bestStreak', 'totalTime', 'wins'];
const SETTING_KEYS = ['sound', 'haptics', 'autoShade', 'patterns', 'theme'];
const BOOLEAN_SETTING_KEYS = ['sound', 'haptics', 'autoShade', 'patterns'];
// Theme is a string, not a boolean: Light / Dark / System.
export const THEMES = ['light', 'dark', 'system'];

export function defaultSettings() {
  return { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system' };
}

export function defaultStats() {
  return { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
}

function nonNegativeInt(value) {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function pickSettings(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = defaultSettings();
  for (const key of BOOLEAN_SETTING_KEYS) if (key in src) out[key] = Boolean(src[key]);
  if (THEMES.includes(src.theme)) out.theme = src.theme;
  // Backward-compat: an older save stored a boolean `dark` instead of `theme`.
  else if (src.theme === undefined && 'dark' in src) out.theme = src.dark ? 'dark' : 'system';
  return out;
}

// ---- extras ---------------------------------------------------------------
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;
export const COUNT_LEN = 10;
const MAX_SCENES = 400;
const MAX_LESSONS = 64;
const MAX_BADGES = 200;

const rec = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const validId = (id) => typeof id === 'string' && ID_RE.test(id);
const dateText = (v) => (typeof v === 'string' && v.length > 0 && v.length <= 32 ? v : null);

export function normalizeCounts(input) {
  const out = Array(COUNT_LEN).fill(0);
  if (Array.isArray(input)) for (let i = 0; i < COUNT_LEN; i++) out[i] = nonNegativeInt(input[i]);
  return out;
}

export function defaultExtras() {
  return { scenes: {}, lessons: [], badges: {}, counts: Array(COUNT_LEN).fill(0), prefs: { leftHanded: false, relaxed: false }, prefsUpdatedAt: 0 };
}

// The clean, fully shaped extras (ids checked, sizes capped, in a fixed order so equal data is equal text).
export function normalizeExtras(input) {
  const src = rec(input);
  const out = defaultExtras();
  for (const id of Object.keys(rec(src.scenes)).filter(validId).sort().slice(0, MAX_SCENES)) {
    const e = rec(src.scenes[id]);
    const first = dateText(e.first);
    if (first === null) continue;
    out.scenes[id] = { first, level: Number.isInteger(e.level) && e.level >= 0 ? e.level : null };
  }
  if (Array.isArray(src.lessons)) out.lessons = [...new Set(src.lessons.filter(validId))].sort().slice(0, MAX_LESSONS);
  for (const id of Object.keys(rec(src.badges)).filter(validId).sort().slice(0, MAX_BADGES)) {
    const day = dateText(src.badges[id]);
    if (day !== null) out.badges[id] = day;
  }
  out.counts = normalizeCounts(src.counts);
  const prefs = rec(src.prefs);
  out.prefs = { leftHanded: Boolean(prefs.leftHanded), relaxed: Boolean(prefs.relaxed) };
  out.prefsUpdatedAt = nonNegativeInt(src.prefsUpdatedAt);
  return out;
}

export function isEmptyExtras(x) {
  return Object.keys(x.scenes).length === 0 && x.lessons.length === 0 && Object.keys(x.badges).length === 0
    && x.counts.every((n) => n === 0) && !x.prefs.leftHanded && !x.prefs.relaxed && x.prefsUpdatedAt === 0;
}

// The earlier first-seen date wins; on a tie the lower level (a number before none).
function betterScene(a, b) {
  if (a.first !== b.first) return a.first < b.first ? a : b;
  if (a.level === b.level) return a;
  if (a.level === null) return b;
  if (b.level === null) return a;
  return a.level <= b.level ? a : b;
}

// What a reset clears: pictures, lessons, badges and counts; the layout preferences stay.
export function clearedExtras(x) {
  return { ...defaultExtras(), prefs: { ...x.prefs }, prefsUpdatedAt: x.prefsUpdatedAt };
}

function mergePrefs(A, B) {
  if (A.prefsUpdatedAt !== B.prefsUpdatedAt) {
    const win = A.prefsUpdatedAt > B.prefsUpdatedAt ? A : B;
    return { ...win.prefs };
  }
  return { leftHanded: A.prefs.leftHanded || B.prefs.leftHanded, relaxed: A.prefs.relaxed || B.prefs.relaxed };
}

function mergeExtras(a, b) {
  const A = a || defaultExtras();
  const B = b || defaultExtras();
  const scenes = {};
  for (const id of new Set([...Object.keys(A.scenes), ...Object.keys(B.scenes)])) {
    const sa = A.scenes[id];
    const sb = B.scenes[id];
    const win = !sa ? sb : (!sb ? sa : betterScene(sa, sb));
    scenes[id] = { first: win.first, level: win.level };
  }
  const badges = {};
  for (const id of new Set([...Object.keys(A.badges), ...Object.keys(B.badges)])) {
    const da = A.badges[id];
    const db = B.badges[id];
    badges[id] = da === undefined ? db : (db === undefined ? da : (da <= db ? da : db));
  }
  return {
    scenes,
    lessons: [...new Set([...A.lessons, ...B.lessons])].sort(),
    badges,
    counts: A.counts.map((n, i) => n + B.counts[i]),
    prefs: mergePrefs(A, B),
    prefsUpdatedAt: Math.max(A.prefsUpdatedAt, B.prefsUpdatedAt),
  };
}

// Coerces a possibly-malformed / partial blob into the clean canonical shape.
export function normalizeProgress(input) {
  const src = input && typeof input === 'object' ? input : {};

  const stats = defaultStats();
  const statsSrc = src.stats && typeof src.stats === 'object' ? src.stats : {};
  for (const key of STAT_KEYS) stats[key] = nonNegativeInt(statsSrc[key]);

  const levels = {};
  const levelsSrc = src.levels && typeof src.levels === 'object' ? src.levels : {};
  for (const [rawLevel, entry] of Object.entries(levelsSrc)) {
    const level = Number(rawLevel);
    if (!Number.isInteger(level) || level < 1 || !entry || typeof entry !== 'object') continue;
    const stars = Math.min(3, nonNegativeInt(entry.stars));
    if (stars <= 0) continue; // only completed levels are synced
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
    updatedAt: nonNegativeInt(src.updatedAt),
  };
  const extras = normalizeExtras(src.extras);
  if (!isEmptyExtras(extras)) out.extras = extras;
  return out;
}

// Combines two progress blobs. Commutative and idempotent for the monotonic fields;
// settings resolve by their own timestamp (last write wins).
//
// `{ reset: true }` is for a SYNC of one player's devices: the blob with the older reset
// mark loses its levels, unlock and stats (see `r` above). Linking two different players
// must not pass it: their histories are both real and are added together.
export function mergeProgress(a, b, { reset = false } = {}) {
  const A = normalizeProgress(a);
  const B = normalizeProgress(b);
  if (reset && A.r != null && B.r != null && A.r !== B.r) {
    const stale = A.r < B.r ? A : B;
    stale.levels = {};
    stale.unlocked = 1;
    stale.stats = defaultStats();
    if (stale.extras) stale.extras = clearedExtras(stale.extras);
  }
  const r = A.r == null ? B.r : (B.r == null ? A.r : Math.max(A.r, B.r));
  // A blob from an older campaign contributes no levels/unlocked once a newer campaign is involved.
  const c = Math.max(A.c, B.c);
  if (A.c < c) { A.levels = {}; A.unlocked = 1; }
  if (B.c < c) { B.levels = {}; B.unlocked = 1; }

  const levels = {};
  const keys = new Set([...Object.keys(A.levels), ...Object.keys(B.levels)]);
  for (const key of keys) {
    const la = A.levels[key];
    const lb = B.levels[key];
    if (!la) { levels[key] = { ...lb }; continue; }
    if (!lb) { levels[key] = { ...la }; continue; }
    const seconds = la.seconds != null && lb.seconds != null
      ? Math.min(la.seconds, lb.seconds)
      : (la.seconds != null ? la.seconds : lb.seconds);
    levels[key] = { stars: Math.max(la.stars, lb.stars), seconds };
  }

  const stats = defaultStats();
  for (const key of STAT_SUM_KEYS) stats[key] = A.stats[key] + B.stats[key];
  stats.bestStreak = Math.max(A.stats.bestStreak, B.stats.bestStreak);

  const settings = A.settingsUpdatedAt >= B.settingsUpdatedAt ? A.settings : B.settings;

  const out = {
    v: PROGRESS_VERSION,
    c,
    r,
    unlocked: Math.max(A.unlocked, B.unlocked),
    levels,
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

// ---- client <-> blob mapping -------------------------------------------

// The client `data.levels` entry is `{done, stars, seconds}`; only done levels sync.
// `extras` is the device's extras (scenes, lessons, badges, dragonCounts, prefs, prefsUpdatedAt), or null.
export function progressFromLocal(data, settings, now = 0, extras = null) {
  const src = data && typeof data === 'object' ? data : {};
  const levels = {};
  const srcLevels = src.levels && typeof src.levels === 'object' ? src.levels : {};
  for (const [rawLevel, entry] of Object.entries(srcLevels)) {
    const level = Number(rawLevel);
    if (!entry || !entry.done || !Number.isInteger(level) || level < 1) continue;
    levels[level] = {
      stars: Math.min(3, nonNegativeInt(entry.stars) || 1),
      seconds: Number.isFinite(entry.seconds) ? Math.max(0, Math.floor(entry.seconds)) : null,
    };
  }
  return normalizeProgress({
    c: src.campaignVersion,
    r: nonNegativeInt(src.progressReset),
    unlocked: src.unlocked,
    levels,
    stats: src.stats,
    settings,
    settingsUpdatedAt: settings && settings.settingsUpdatedAt,
    updatedAt: now,
    extras: extras ? {
      scenes: extras.scenes,
      lessons: extras.lessons,
      badges: extras.badges,
      counts: extras.dragonCounts,
      prefs: { leftHanded: rec(extras.prefs).leftHanded, relaxed: rec(extras.prefs).relaxed },
      prefsUpdatedAt: extras.prefsUpdatedAt,
    } : undefined,
  });
}

// What a device sends on each sync: monotonic fields (max-merged, idempotent) and
// cumulative stats as a DELTA since `baseline` (so retries never double-count).
//
// `knownLevels` is the `levels` map from the server's last reply in this session. Levels
// the server already has at least as good are left out, so after the first sync of a
// session a win sends one level instead of the whole campaign (about 30 KB at 1000
// levels). The server merges whatever arrives, so leaving levels out loses nothing.
// Without it (first sync, new identity, after a reset) every level is sent.
// The dragon counts go as a delta from `extras.syncedCounts` (the server's totals at the last reply), like stats.
export function syncPayload(data, settings, baseline, now = 0, knownLevels = null, extras = null) {
  const current = progressFromLocal(data, settings, now, extras);
  if (knownLevels && typeof knownLevels === 'object') {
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
    const sent = normalizeCounts(rec(extras).syncedCounts);
    out.extras = { ...out.extras, counts: out.extras.counts.map((n, i) => Math.max(0, n - sent[i])) };
    if (isEmptyExtras(out.extras)) delete out.extras;
  }
  return out;
}

// Folds a server blob back into the client's `data` and `settings`. Returns true when
// something changed, so the caller only re-saves (and re-renders) when it matters.
//
// `sentStats` is the `data.stats` snapshot taken when the request was sent. A game
// finished while the request was in flight is in `data.stats` but not in the server's
// totals; without the snapshot the reply overwrote it and that game was lost from the
// stats. With it, the difference is kept locally (and sent on the next sync, because
// `syncedStats` is the server's totals).
//
// `ext` ({ extras, sentCounts }) is the device's extras, changed in place, and the dragon counts as they were when the request
// was sent. A reply without an `extras` part (a Worker that does not know it) changes nothing there.
export function applyServerProgress(data, settings, blob, sentStats = null, ext = null) {
  const server = normalizeProgress(blob);
  // An older campaign on the server must not restore unlocks/levels into the remapped campaign.
  if (server.c < CAMPAIGN_VERSION) { server.levels = {}; server.unlocked = 1; }
  let changed = false;

  // The player reset their progress on another device after this one last synced: what is
  // saved here is from before the reset. Clear it (as "Reset progress" does locally) and
  // take the server's state. The caller can tell by `data.progressReset` having changed.
  if (server.r != null && server.r > nonNegativeInt(data.progressReset)) {
    data.levels = {};
    data.unlocked = 1;
    data.stats = defaultStats();
    data.daily = {};
    data.streak = 0;
    data.lastDaily = '';
    data.race = {};
    data.raceResult = null;
    data.progressReset = server.r;
    sentStats = null;
    changed = true;
    if (ext && ext.extras) {
      Object.assign(ext.extras, { scenes: {}, lessons: [], badges: {}, dragonCounts: Array(COUNT_LEN).fill(0), syncedCounts: Array(COUNT_LEN).fill(0) });
      ext.sentCounts = null;
    }
  }

  const unlocked = Math.max(nonNegativeInt(data.unlocked) || 1, server.unlocked);
  if (unlocked !== data.unlocked) { data.unlocked = unlocked; changed = true; }

  if (!data.levels || typeof data.levels !== 'object') data.levels = {};
  for (const [key, entry] of Object.entries(server.levels)) {
    const level = Number(key);
    const mine = data.levels[level];
    const haveMine = Boolean(mine && mine.done);
    const stars = Math.max(haveMine ? mine.stars || 0 : 0, entry.stars);
    let seconds = entry.seconds;
    if (haveMine && Number.isFinite(mine.seconds)) {
      seconds = entry.seconds != null ? Math.min(mine.seconds, entry.seconds) : mine.seconds;
    }
    if (!haveMine || stars !== (mine.stars || 0) || seconds !== mine.seconds) {
      data.levels[level] = { done: true, stars, seconds };
      changed = true;
    }
  }

  const nextStats = { ...server.stats };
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
      if (settings[key] !== server.settings[key]) { settings[key] = server.settings[key]; changed = true; }
    }
    settings.settingsUpdatedAt = server.settingsUpdatedAt;
  }

  if (ext && ext.extras && blob && typeof blob === 'object' && blob.extras && typeof blob.extras === 'object' && foldExtras(ext, normalizeExtras(blob.extras))) changed = true;

  data.progressUpdatedAt = server.updatedAt;
  data.syncedStats = { ...server.stats };
  return changed;
}

// Folds the server's extras into the device's. Returns true when something changed.
function foldExtras(ext, X) {
  const L = ext.extras;
  let changed = false;
  if (!L.scenes || typeof L.scenes !== 'object') L.scenes = {};
  for (const [id, s] of Object.entries(X.scenes)) {
    const mine = L.scenes[id];
    const win = mine ? betterScene(mine, s) : s;
    if (!mine || mine.first !== win.first || mine.level !== win.level) { L.scenes[id] = { first: win.first, level: win.level }; changed = true; }
  }
  if (!Array.isArray(L.lessons)) L.lessons = [];
  for (const id of X.lessons) if (!L.lessons.includes(id)) { L.lessons.push(id); changed = true; }
  if (!L.badges || typeof L.badges !== 'object') L.badges = {};
  for (const [id, day] of Object.entries(X.badges)) {
    if (L.badges[id] === undefined || day < L.badges[id]) { L.badges[id] = day; changed = true; }
  }
  const mine = normalizeCounts(L.dragonCounts);
  const sent = ext.sentCounts ? normalizeCounts(ext.sentCounts) : null;
  const next = X.counts.map((total, i) => (sent ? total + Math.max(0, mine[i] - sent[i]) : Math.max(total, mine[i])));
  if (JSON.stringify(next) !== JSON.stringify(L.dragonCounts)) { L.dragonCounts = next; changed = true; }
  if (JSON.stringify(X.counts) !== JSON.stringify(L.syncedCounts)) { L.syncedCounts = [...X.counts]; changed = true; }
  const stamp = nonNegativeInt(L.prefsUpdatedAt);
  if (!L.prefs || typeof L.prefs !== 'object') L.prefs = {};
  if (X.prefsUpdatedAt > stamp) {
    L.prefs.leftHanded = X.prefs.leftHanded;
    L.prefs.relaxed = X.prefs.relaxed;
    L.prefsUpdatedAt = X.prefsUpdatedAt;
    changed = true;
  } else if (X.prefsUpdatedAt === stamp) {
    for (const key of ['leftHanded', 'relaxed']) if (X.prefs[key] && !L.prefs[key]) { L.prefs[key] = true; changed = true; }
  }
  return changed;
}
