// The parked-game snapshot (docs/FRIENDS_PROTOCOL.md section 9): its shape, its checksum, and the strict reader
// that decides whether stored text is a snapshot that may be restored.
import type { GameSnapshot, Screen } from '../store/types';

export interface ParkedGame extends GameSnapshot {
  v: 1;
  /** A new UUID per park. */
  id: string;
  /** Device time, ms. */
  createdAt: number;
  /** The match it was parked for; null until known (the challenger parks before the room exists). */
  roomCode: string | null;
  /** The owning tab (web); 'native' in the apps. */
  tabId: string;
  /** Device time, ms. Refreshed every 30 s by the owner, only where navigator.locks is missing. */
  heartbeatAt: number;
  /** The whole screen stack. */
  nav: Screen[];
  /**
   * The mark of the normal save's in-progress entry for this board, taken right after the save was flushed at park
   * time, or 'none' when the normal save does not hold the board (a replay, a tester jump, no board). See parkedStale.ts.
   */
  saveMark: string;
  /** 8 lower-case hex characters over the game itself (see gameChecksum). */
  checksum: string;
}

/** Every screen name a stored nav stack may hold. */
const SCREENS: readonly Screen[] = ['home', 'play', 'levels', 'daily', 'friends', 'h2h', 'settings', 'stats', 'scrapbook', 'family', 'school'];

/** JSON with object keys sorted, `undefined` keys left out and no spaces: the same game always gives the same text. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
}

/** FNV-1a (32 bit) over the UTF-8 bytes of the text, as 8 lower-case hex characters. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The checksum of a game: over `{ mode, level, date, elapsedMs, play }` in canonical form. */
export function checksumOf(game: Pick<GameSnapshot, 'mode' | 'level' | 'date' | 'elapsedMs' | 'play'>): string {
  const { mode, level, date, elapsedMs, play } = game;
  return fnv1a(canonical({ mode, level, date, elapsedMs, play }));
}

export interface SnapshotMeta {
  id: string;
  createdAt: number;
  roomCode: string | null;
  tabId: string;
  nav: Screen[];
  saveMark: string;
}

export function buildSnapshot(game: GameSnapshot, meta: SnapshotMeta): ParkedGame {
  return {
    v: 1,
    id: meta.id,
    createdAt: meta.createdAt,
    roomCode: meta.roomCode,
    tabId: meta.tabId,
    heartbeatAt: meta.createdAt,
    nav: [...meta.nav],
    saveMark: meta.saveMark,
    mode: game.mode,
    level: game.level,
    date: game.date,
    paused: game.paused,
    elapsedMs: game.elapsedMs,
    play: game.play,
    hint: game.hint,
    losses: game.losses,
    checksum: checksumOf(game),
  };
}

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => x !== null && typeof x === 'object' && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isMarks = (x: unknown, cells: number): boolean => Array.isArray(x) && x.length === cells && x.every((m) => m === 0 || m === 1 || m === 2);

function goodPlay(play: unknown): boolean {
  if (!isRec(play) || !isRec(play.puzzle)) return false;
  const { n, regions, solution } = play.puzzle;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return false;
  if (!Array.isArray(regions) || regions.length !== n * n || !Array.isArray(solution) || solution.length !== n) return false;
  const stacks = [play.undo, play.redo].every((stack) => Array.isArray(stack) && stack.every((marks) => isMarks(marks, n * n)));
  const flags = typeof play.done === 'boolean' && typeof play.lost === 'boolean' && typeof play.secondWindUsed === 'boolean';
  return stacks && flags && isMarks(play.marks, n * n) && isCount(play.puffs) && isCount(play.hintsUsed) && isCount(play.elapsedMs) && play.lastTap === null;
}

function goodGame(s: Rec): boolean {
  if (typeof s.paused !== 'boolean' || !isCount(s.elapsedMs) || !isRec(s.losses)) return false;
  if (s.level !== null && typeof s.level !== 'number') return false;
  if (s.date !== null && typeof s.date !== 'string') return false;
  if (s.hint !== null && !isRec(s.hint)) return false;
  if (s.play === null) return s.mode === null;
  return (s.mode === 'campaign' || s.mode === 'daily') && goodPlay(s.play) && !(s.play as Rec).done;
}

function goodEnvelope(s: Rec): boolean {
  const nav = Array.isArray(s.nav) && s.nav.length > 0 && s.nav.every((screen) => SCREENS.includes(screen as Screen));
  const room = s.roomCode === null || typeof s.roomCode === 'string';
  return s.v === 1 && typeof s.id === 'string' && typeof s.tabId === 'string' && isCount(s.createdAt) && isCount(s.heartbeatAt) && nav && room && typeof s.saveMark === 'string' && typeof s.checksum === 'string';
}

export type ReadResult = { ok: true; snapshot: ParkedGame } | { ok: false; why: string };

/** Reads stored text. Only a complete snapshot whose game matches its own checksum is accepted. */
export function parseSnapshot(text: string): ReadResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, why: 'the parked game is not readable JSON' };
  }
  if (!isRec(value) || !goodEnvelope(value) || !goodGame(value)) return { ok: false, why: 'the parked game does not have the expected shape' };
  const snapshot = value as unknown as ParkedGame;
  if (checksumOf(snapshot) !== snapshot.checksum) return { ok: false, why: 'the parked game does not match its checksum' };
  return { ok: true, snapshot };
}

/** The snapshot in the text, or null when it is not one that may be restored. */
export function readSnapshot(text: string): ParkedGame | null {
  const read = parseSnapshot(text);
  return read.ok ? read.snapshot : null;
}

/** Who owns the stored text, as far as it can be read (an unreadable snapshot has no owner). */
export function ownerOf(text: string): { tabId: string; heartbeatAt: number } | null {
  try {
    const value: unknown = JSON.parse(text);
    if (isRec(value) && typeof value.tabId === 'string' && isCount(value.heartbeatAt)) return { tabId: value.tabId, heartbeatAt: value.heartbeatAt };
  } catch {
    /* no owner can be read */
  }
  return null;
}
