// Game Center leaderboards: the board table and the pure helpers.
//
// Four boards under the bundle id com.brewdadlabs.stinkdoku (docs/GAME_CENTER_LEADERBOARDS.md says what to create in
// App Store Connect). Everything here is pure and has no imports.

export const IDS = Object.freeze({
  daily: 'com.brewdadlabs.stinkdoku.daily',
  streak: 'com.brewdadlabs.stinkdoku.streak.best',
  h2h: 'com.brewdadlabs.stinkdoku.h2h.wins',
  stars: 'com.brewdadlabs.stinkdoku.stars.total',
});

export interface Board {
  key: string;
  /** 'asc' = lower is better (time), 'desc' = higher is better. */
  sort: 'asc' | 'desc';
  /** The score range entered in App Store Connect; a score outside it is dropped, not sent. */
  min: number;
  max: number;
  /** The board resets each UTC day, so a score is only valid on the day it was earned. */
  recurring: boolean;
  /**
   * Milliseconds per board unit. The game measures time in ms, but App Store Connect has no millisecond score format:
   * the daily board is in centiseconds, so the app sends ms / 10.
   */
  unitMs?: number;
}

export const BOARDS: Readonly<Record<string, Readonly<Board>>> = Object.freeze({
  [IDS.daily]: Object.freeze({ key: 'daily', sort: 'asc', min: 1, max: 360_000, recurring: true, unitMs: 10 } as const),
  [IDS.streak]: Object.freeze({ key: 'streak', sort: 'desc', min: 1, max: 10_000, recurring: false } as const),
  [IDS.h2h]: Object.freeze({ key: 'h2h', sort: 'desc', min: 1, max: 1_000_000, recurring: false } as const),
  [IDS.stars]: Object.freeze({ key: 'stars', sort: 'desc', min: 1, max: 100_000, recurring: false } as const),
});

export const STORAGE_KEY = 'stinky-leaderboards-v1';
/** Real (not "not signed in") failures before an entry is dropped. */
export const MAX_TRIES = 12;
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const SEND_TIMEOUT_MS = 15_000;

// A plugin answer with one of these reasons means "not now", not "this score is bad": keep it queued, count no try.
export const WAIT_REASONS = new Set(['not_signed_in', 'unavailable', 'not_configured', 'web', 'cancelled']);

export interface Entry {
  score: number;
  day: string;
  at: number;
  tries: number;
}
export type Pending = Record<string, Entry>;
export interface State {
  v: 1;
  optIn: boolean;
  pending: Pending;
  sent: Record<string, { score: number; day: string }>;
}

/**
 * Total flames for the Flames board: the best stars per campaign level, summed. Only cleared levels count, each at
 * most 3, so a replay adds at most the improvement on that level.
 */
export function levelStarsTotal(levels: unknown): number {
  if (!levels || typeof levels !== 'object') return 0;
  let total = 0;
  for (const e of Object.values(levels as Record<string, unknown>)) {
    if (!e || typeof e !== 'object' || (e as { done?: unknown }).done !== true) continue;
    total += Math.min(3, Math.max(0, Math.trunc(Number((e as { stars?: unknown }).stars) || 0)));
  }
  return total;
}

/** The game's raw value (ms for the daily board) in the board's own units (centiseconds for daily). */
export function toBoardUnits(id: string, raw: unknown): number {
  const board = BOARDS[id];
  const n = Number(raw);
  if (!board || !Number.isFinite(n)) return Number.NaN;
  return board.unitMs ? n / board.unitMs : n;
}

/** Integer score (already in board units) if it is valid for the board, else null. */
export function normalizeScore(id: string, score: unknown): number | null {
  const board = BOARDS[id];
  const n = Number(score);
  if (!board || !Number.isFinite(n)) return null;
  const v = Math.round(n);
  return v >= board.min && v <= board.max ? v : null;
}

/** True when `a` beats `b` on this board (ascending: lower wins; descending: higher wins). */
export function isBetter(id: string, a: number, b: number): boolean {
  const board = BOARDS[id];
  if (!board) return false;
  if (!Number.isFinite(b)) return Number.isFinite(a);
  return board.sort === 'asc' ? a < b : a > b;
}

export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const emptyState = (): State => ({ v: 1, optIn: false, pending: {}, sent: {} });

function cleanEntry(id: string, e: unknown): Entry | null {
  if (!e || typeof e !== 'object' || !BOARDS[id]) return null;
  const r = e as Record<string, unknown>;
  const score = normalizeScore(id, r.score);
  if (score === null) return null;
  return { score, day: typeof r.day === 'string' ? r.day : '', at: Number(r.at) || 0, tries: Math.max(0, Number(r.tries) || 0) };
}

export function parseState(text: string): State {
  const out = emptyState();
  try {
    const raw = JSON.parse(text) as Record<string, Record<string, unknown> | undefined> & { optIn?: unknown };
    if (!raw || typeof raw !== 'object') return out;
    out.optIn = raw.optIn === true;
    for (const id of Object.keys(BOARDS)) {
      const p = cleanEntry(id, raw.pending?.[id]);
      if (p) out.pending[id] = p;
      const s = cleanEntry(id, raw.sent?.[id]);
      if (s) out.sent[id] = { score: s.score, day: s.day };
    }
  } catch {
    /* corrupt or missing: start clean */
  }
  return out;
}

/**
 * Merge a new entry into the queue (pure). One entry per board: the best score wins. On a recurring board a newer day
 * replaces an older one, and an older day never replaces a newer one.
 */
export function mergePending(pending: Pending, id: string, entry: Entry): Pending {
  const board = BOARDS[id];
  if (!board) return pending;
  const next = { ...pending };
  const old = next[id];
  if (!old) next[id] = entry;
  else if (board.recurring && entry.day !== old.day) {
    if (entry.day > old.day) next[id] = entry;
  } else if (isBetter(id, entry.score, old.score)) next[id] = { ...entry, tries: 0 };
  return next;
}

