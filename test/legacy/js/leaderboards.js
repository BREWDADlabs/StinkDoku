// Game Center leaderboards (native iOS only; a no-op everywhere else).
//
// Four boards under the bundle id com.brewdadlabs.stinkdoku (
// for what to create in App Store Connect). This module is the whole client side:
//
//   * `submitScore(id, score)`   — validates, queues, then sends via the native `GameServices` plugin.
//   * `showLeaderboards(id?)`    — opens Apple's Game Center sheet.
//   * a small pending queue persisted in localStorage, so an offline / signed-out / failed submit is
//     retried on the next launch, when Game Center becomes available, or when the app resumes.
//
// Rules: never block gameplay, never throw (every export resolves), do nothing on the plain web PWA,
// on Android, or until the player has used Settings -> Sign in on this device (the opt-in flag).
//
// Deliberately self-contained: no imports, so a returning web player's cached old modules can never
// break on a name this file exports, and so it is unit-testable with a fake plugin and fake storage.

export const IDS = Object.freeze({
  daily: 'com.brewdadlabs.stinkdoku.daily',
  streak: 'com.brewdadlabs.stinkdoku.streak.best',
  h2h: 'com.brewdadlabs.stinkdoku.h2h.wins',
  stars: 'com.brewdadlabs.stinkdoku.stars.total',
});

// sort: 'asc' = lower is better (time), 'desc' = higher is better. min/max mirror the score range
// entered in App Store Connect; a score outside it is dropped rather than sent (Apple would reject it).
// recurring: the board resets each UTC day, so a score is only valid on the day it was earned.
// unitMs: the game measures time in ms; App Store Connect has no millisecond elapsed-time format, so the daily
// board uses ELAPSED_TIME_CENTISECOND and the app sends ms / 10. Range 1 cs .. 1 h.
export const BOARDS = Object.freeze({
  [IDS.daily]: Object.freeze({ key: 'daily', sort: 'asc', min: 1, max: 360_000, recurring: true, unitMs: 10 }),
  [IDS.streak]: Object.freeze({ key: 'streak', sort: 'desc', min: 1, max: 10_000, recurring: false }),
  [IDS.h2h]: Object.freeze({ key: 'h2h', sort: 'desc', min: 1, max: 1_000_000, recurring: false }),
  [IDS.stars]: Object.freeze({ key: 'stars', sort: 'desc', min: 1, max: 100_000, recurring: false }),
});

export const STORAGE_KEY = 'stinky-leaderboards-v1';
export const MAX_TRIES = 12; // real (non-"not signed in") failures before an entry is dropped
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const SEND_TIMEOUT_MS = 15_000;

// A plugin answer with one of these reasons means "not now", not "this score is bad": keep it queued
// and do not count a try.
const WAIT_REASONS = new Set(['not_signed_in', 'unavailable', 'not_configured', 'web', 'cancelled']);

/**
 * Total flames for the Flames board: the best stars per campaign level, summed (pure).
 * `levels` is the saved map { [level]: { done, stars } }. Only cleared levels count, each at most 3, so a
 * replay can never add more than the improvement on that level, and replaying easy levels cannot pad it.
 */
export function levelStarsTotal(levels) {
  if (!levels || typeof levels !== 'object') return 0;
  let total = 0;
  for (const key of Object.keys(levels)) {
    const e = levels[key];
    if (!e || typeof e !== 'object' || e.done !== true) continue;
    total += Math.min(3, Math.max(0, Math.trunc(Number(e.stars) || 0)));
  }
  return total;
}

/** The game's raw value (ms for the daily board) in the board's own units (centiseconds for daily). */
export function toBoardUnits(id, raw) {
  const board = BOARDS[id];
  const n = Number(raw);
  if (!board || !Number.isFinite(n)) return NaN;
  return board.unitMs ? n / board.unitMs : n;
}

/** Integer score (already in board units) if it is valid for the board, else null. */
export function normalizeScore(id, score) {
  const board = BOARDS[id];
  const n = Number(score);
  if (!board || !Number.isFinite(n)) return null;
  const v = Math.round(n);
  return v >= board.min && v <= board.max ? v : null;
}

/** True when `a` beats `b` on this board (ascending: lower wins; descending: higher wins). */
export function isBetter(id, a, b) {
  const board = BOARDS[id];
  if (!board) return false;
  if (!Number.isFinite(b)) return Number.isFinite(a);
  return board.sort === 'asc' ? a < b : a > b;
}

const utcDay = ms => new Date(ms).toISOString().slice(0, 10);

function emptyState() {
  return { v: 1, optIn: false, pending: {}, sent: {} };
}

function cleanEntry(id, e) {
  if (!e || typeof e !== 'object' || !BOARDS[id]) return null;
  const score = normalizeScore(id, e.score);
  if (score === null) return null;
  return { score, day: typeof e.day === 'string' ? e.day : '', at: Number(e.at) || 0, tries: Math.max(0, Number(e.tries) || 0) };
}

function parseState(text) {
  const out = emptyState();
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object') return out;
    out.optIn = raw.optIn === true;
    for (const id of Object.keys(BOARDS)) {
      const p = cleanEntry(id, raw.pending && raw.pending[id]);
      if (p) out.pending[id] = p;
      const s = cleanEntry(id, raw.sent && raw.sent[id]);
      if (s) out.sent[id] = { score: s.score, day: s.day };
    }
  } catch {
    /* corrupt or missing — start clean */
  }
  return out;
}

/**
 * Merge a new entry into the queue (pure). One entry per board: the best score wins. On a recurring
 * board a newer day replaces an older one, and an older day never replaces a newer one.
 */
export function mergePending(pending, id, entry) {
  const board = BOARDS[id];
  if (!board) return pending;
  const next = { ...pending };
  const old = next[id];
  if (!old) {
    next[id] = entry;
  } else if (board.recurring && entry.day !== old.day) {
    if (entry.day > old.day) next[id] = entry;
  } else if (isBetter(id, entry.score, old.score)) {
    next[id] = { ...entry, tries: 0 };
  }
  return next;
}

function withTimeout(promise, ms) {
  let timer;
  const limit = new Promise(resolve => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * Build a leaderboards instance. `env` is injectable for tests:
 *   plugin()   -> the native GameServices plugin object, or undefined (web)
 *   storage    -> { getItem, setItem, removeItem } (default: localStorage, guarded)
 *   now()      -> epoch ms
 *   onResume   -> optional (fn) => unsubscribe; flushes the queue when the app resumes
 */
export function createLeaderboards(env = {}) {
  const getPlugin = env.plugin || (() => {
    const cap = typeof globalThis !== 'undefined' ? globalThis.Capacitor : undefined;
    return cap && cap.Plugins ? cap.Plugins.GameServices : undefined;
  });
  const now = env.now || (() => Date.now());
  const store = () => {
    if (env.storage) return env.storage;
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  };
  const sendTimeout = env.sendTimeoutMs || SEND_TIMEOUT_MS;

  function load() {
    try {
      const s = store();
      const text = s ? s.getItem(STORAGE_KEY) : null;
      return text ? parseState(text) : emptyState();
    } catch {
      return emptyState();
    }
  }
  function save(state) {
    try {
      const s = store();
      if (s) s.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage full / blocked — the queue is a convenience */
    }
  }

  // The plugin only exists inside the native app, and only the iOS build has submitScore.
  function boardPlugin(method) {
    try {
      const p = getPlugin();
      return p && typeof p[method] === 'function' ? p : null;
    } catch {
      return null;
    }
  }
  const call = async (p, method, arg) => {
    try {
      const result = await withTimeout(Promise.resolve(arg === undefined ? p[method]() : p[method](arg)), sendTimeout);
      return result && typeof result === 'object' ? result : { ok: false, reason: 'unavailable' };
    } catch {
      return { ok: false, reason: 'error' };
    }
  };

  // One operation at a time, so two quick wins cannot interleave their reads and writes of the queue.
  let chain = Promise.resolve();
  const serial = fn => {
    const run = chain.then(fn, fn);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };

  async function flushNow() {
    const state = load();
    const p = boardPlugin('submitScore');
    if (!p || !state.optIn) return { sent: 0, pending: Object.keys(state.pending).length };
    const t = now();
    const today = utcDay(t);
    let sent = 0;
    for (const id of Object.keys(state.pending)) {
      const e = state.pending[id];
      const board = BOARDS[id];
      if ((board.recurring && e.day !== today) || t - e.at > MAX_AGE_MS || e.tries >= MAX_TRIES) delete state.pending[id];
    }
    for (const id of Object.keys(state.pending)) {
      const e = state.pending[id];
      const res = await call(p, 'submitScore', { id, score: e.score });
      if (res.ok === true) {
        state.sent[id] = { score: e.score, day: e.day };
        delete state.pending[id];
        sent += 1;
      } else if (WAIT_REASONS.has(res.reason)) {
        break; // not signed in / not available: everything else would fail the same way
      } else {
        e.tries += 1;
        if (e.tries >= MAX_TRIES) delete state.pending[id];
      }
    }
    save(state);
    return { sent, pending: Object.keys(state.pending).length };
  }

  /** Retry everything queued. Never throws. */
  function flushPending() {
    return serial(flushNow).catch(() => ({ sent: 0, pending: 0 }));
  }

  /**
   * Queue a score and try to send it. Resolves { status } where status is one of
   * 'sent' | 'queued' | 'skipped' | 'noop' | 'invalid'. Never throws, never rejects.
   * `opts.day` is the UTC date (YYYY-MM-DD) the score was earned on; only the recurring daily board uses it.
   */
  function submitScore(id, score, opts = {}) {
    return serial(async () => {
      const board = BOARDS[id];
      if (!board) return { status: 'invalid' };
      const value = normalizeScore(id, toBoardUnits(id, score));
      if (value === null) return { status: 'invalid' };
      if (!boardPlugin('submitScore')) return { status: 'noop' }; // plain web PWA, or Android
      const state = load();
      if (!state.optIn) return { status: 'noop' };
      const t = now();
      const day = board.recurring ? (typeof opts.day === 'string' && opts.day ? opts.day : utcDay(t)) : '';
      const done = state.sent[id];
      if (done && (!board.recurring || done.day === day) && !isBetter(id, value, done.score)) return { status: 'skipped' };
      state.pending = mergePending(state.pending, id, { score: value, day, at: t, tries: 0 });
      save(state);
      const result = await flushNow();
      const after = load();
      return { status: after.pending[id] ? 'queued' : result.sent ? 'sent' : 'skipped' };
    }).catch(() => ({ status: 'queued' }));
  }

  /** Open the Game Center sheet (a single board when `id` is given). Resolves { ok, reason? }. */
  function showLeaderboards(id) {
    return serial(async () => {
      const p = boardPlugin('showLeaderboards');
      if (!p) return { ok: false, reason: 'web' };
      if (!load().optIn) return { ok: false, reason: 'not_signed_in' };
      const res = await call(p, 'showLeaderboards', id && BOARDS[id] ? { id } : {});
      return { ok: res.ok === true, reason: res.ok === true ? undefined : res.reason || 'error' };
    }).catch(() => ({ ok: false, reason: 'error' }));
  }

  /** Called after an explicit, successful Game Center sign-in in Settings. */
  function markOptIn() {
    const state = load();
    state.optIn = true;
    save(state);
  }

  /** True only in the native iOS app, after the player has signed in to Game Center here. */
  function enabled() {
    return Boolean(boardPlugin('submitScore') && boardPlugin('showLeaderboards') && load().optIn);
  }

  /**
   * Quietly re-establish the Game Center session after a launch (no sign-in sheet), then retry the
   * queue. Resolves true when the player is signed in. Never throws; false on web / Android / signed out.
   */
  function restore() {
    return serial(async () => {
      if (!enabled()) return false;
      const p = getPlugin();
      let signedIn = false;
      if (typeof p.isAvailable === 'function') {
        const st = await call(p, 'isAvailable');
        signedIn = st.available === true && st.signedIn === true;
      }
      if (!signedIn && typeof p.restoreSession === 'function') {
        const r = await call(p, 'restoreSession');
        signedIn = r.signedIn === true;
      }
      if (signedIn) await flushNow();
      return signedIn;
    }).catch(() => false);
  }

  /** Wire the resume retry. Safe to call once at boot; returns an unsubscribe function. */
  function init(onResume = env.onResume) {
    let off = () => {};
    try {
      if (typeof onResume === 'function') {
        const unsub = onResume(() => {
          if (enabled()) restore();
        });
        if (typeof unsub === 'function') off = unsub;
      }
    } catch {
      /* ignore */
    }
    return off;
  }

  /** Forget everything stored here (used by "Delete my data"). */
  function clearAll() {
    try {
      const s = store();
      if (s) s.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  return { submitScore, showLeaderboards, flushPending, markOptIn, enabled, restore, init, clearAll };
}

const instance = createLeaderboards();
export const submitScore = instance.submitScore;
export const showLeaderboards = instance.showLeaderboards;
export const flushPending = instance.flushPending;
export const markOptIn = instance.markOptIn;
export const enabled = instance.enabled;
export const restore = instance.restore;
export const init = instance.init;
export const clearAll = instance.clearAll;
