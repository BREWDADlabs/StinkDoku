// The `extras` part of the progress blob: what the scrapbook, the lessons, the badges and the dragon counts hold, and the two
// layout preferences. Pure; the same rules as src/shared/progress.js (the server's copy), which a test compares on random data.
// Pictures, lessons and badges are unions (the earlier first-seen date wins), counts are summed as deltas like stats, and the
// preferences are last write wins by their own stamp. The part is left out of a blob when empty.

export const COUNT_LEN = 10;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;
const MAX_SCENES = 400;
const MAX_LESSONS = 64;
const MAX_BADGES = 200;

export interface SceneBlob {
  first: string;
  level: number | null;
}

export interface ExtrasBlob {
  scenes: Record<string, SceneBlob>;
  lessons: string[];
  badges: Record<string, string>;
  counts: number[];
  prefs: { leftHanded: boolean; relaxed: boolean };
  prefsUpdatedAt: number;
}

/** The device's extras (the shape of Extras in platform/saveTypes), as far as sync reads and changes them. */
export interface LocalExtras {
  scenes?: Record<string, SceneBlob>;
  lessons?: string[];
  badges?: Record<string, string>;
  dragonCounts?: number[];
  /** The server's dragon totals at the last reply: the counts go as a delta from it. */
  syncedCounts?: number[];
  prefs?: { leftHanded?: boolean; relaxed?: boolean; [key: string]: unknown };
  prefsUpdatedAt?: number;
  [key: string]: unknown;
}

/** The device's extras, changed in place by a reply, and the dragon counts as they were when the request was sent. */
export interface ExtrasSync {
  extras: LocalExtras;
  sentCounts: number[] | null;
}

type Rec = Record<string, unknown>;
const rec = (x: unknown): Rec => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Rec) : {});
const int = (v: unknown): number => (Number.isFinite(v) ? Math.max(0, Math.floor(v as number)) : 0);
const validId = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id);
const dateText = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 32 ? v : null);

export function normalizeCounts(input: unknown): number[] {
  const out = Array<number>(COUNT_LEN).fill(0);
  if (Array.isArray(input)) for (let i = 0; i < COUNT_LEN; i++) out[i] = int(input[i]);
  return out;
}

export function defaultExtras(): ExtrasBlob {
  return { scenes: {}, lessons: [], badges: {}, counts: Array<number>(COUNT_LEN).fill(0), prefs: { leftHanded: false, relaxed: false }, prefsUpdatedAt: 0 };
}

/** The clean, fully shaped extras (ids checked, sizes capped, in a fixed order so equal data is equal text). */
export function normalizeExtras(input: unknown): ExtrasBlob {
  const src = rec(input);
  const out = defaultExtras();
  const scenes = rec(src.scenes);
  for (const id of Object.keys(scenes).filter(validId).sort().slice(0, MAX_SCENES)) {
    const e = rec(scenes[id]);
    const first = dateText(e.first);
    if (first === null) continue;
    out.scenes[id] = { first, level: Number.isInteger(e.level) && (e.level as number) >= 0 ? (e.level as number) : null };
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

export function isEmptyExtras(x: ExtrasBlob): boolean {
  return (
    Object.keys(x.scenes).length === 0 && x.lessons.length === 0 && Object.keys(x.badges).length === 0 && x.counts.every((n) => n === 0) && !x.prefs.leftHanded && !x.prefs.relaxed && x.prefsUpdatedAt === 0
  );
}

/** The earlier first-seen date wins; on a tie the lower level (a number before none). */
function betterScene(a: SceneBlob, b: SceneBlob): SceneBlob {
  if (a.first !== b.first) return a.first < b.first ? a : b;
  if (a.level === b.level) return a;
  if (a.level === null) return b;
  if (b.level === null) return a;
  return a.level <= b.level ? a : b;
}

/** What a reset clears: pictures, lessons, badges and counts; the layout preferences stay. */
export function clearedExtras(x: ExtrasBlob): ExtrasBlob {
  return { ...defaultExtras(), prefs: { ...x.prefs }, prefsUpdatedAt: x.prefsUpdatedAt };
}

function mergePrefs(A: ExtrasBlob, B: ExtrasBlob): ExtrasBlob['prefs'] {
  if (A.prefsUpdatedAt !== B.prefsUpdatedAt) return { ...(A.prefsUpdatedAt > B.prefsUpdatedAt ? A : B).prefs };
  return { leftHanded: A.prefs.leftHanded || B.prefs.leftHanded, relaxed: A.prefs.relaxed || B.prefs.relaxed };
}

export function mergeExtras(a: ExtrasBlob | undefined, b: ExtrasBlob | undefined): ExtrasBlob {
  const A = a ?? defaultExtras();
  const B = b ?? defaultExtras();
  const scenes: Record<string, SceneBlob> = {};
  for (const id of new Set([...Object.keys(A.scenes), ...Object.keys(B.scenes)])) {
    const sa = A.scenes[id];
    const sb = B.scenes[id];
    const win = (!sa ? sb : !sb ? sa : betterScene(sa, sb)) as SceneBlob;
    scenes[id] = { first: win.first, level: win.level };
  }
  const badges: Record<string, string> = {};
  for (const id of new Set([...Object.keys(A.badges), ...Object.keys(B.badges)])) {
    const da = A.badges[id];
    const db = B.badges[id];
    badges[id] = (da === undefined ? db : db === undefined ? da : da <= db ? da : db) as string;
  }
  return {
    scenes,
    lessons: [...new Set([...A.lessons, ...B.lessons])].sort(),
    badges,
    counts: A.counts.map((n, i) => n + (B.counts[i] as number)),
    prefs: mergePrefs(A, B),
    prefsUpdatedAt: Math.max(A.prefsUpdatedAt, B.prefsUpdatedAt),
  };
}

/** Clears what a reset clears on the device (the preferences stay), and forgets what was sent. */
export function resetLocalExtras(ext: ExtrasSync): void {
  Object.assign(ext.extras, { scenes: {}, lessons: [], badges: {}, dragonCounts: Array<number>(COUNT_LEN).fill(0), syncedCounts: Array<number>(COUNT_LEN).fill(0) });
  ext.sentCounts = null;
}

function foldPrefs(L: LocalExtras, X: ExtrasBlob): boolean {
  let changed = false;
  const stamp = int(L.prefsUpdatedAt);
  if (!L.prefs || typeof L.prefs !== 'object') L.prefs = {};
  if (X.prefsUpdatedAt > stamp) {
    L.prefs.leftHanded = X.prefs.leftHanded;
    L.prefs.relaxed = X.prefs.relaxed;
    L.prefsUpdatedAt = X.prefsUpdatedAt;
    changed = true;
  } else if (X.prefsUpdatedAt === stamp) {
    for (const key of ['leftHanded', 'relaxed'] as const) {
      if (X.prefs[key] && !L.prefs[key]) {
        L.prefs[key] = true;
        changed = true;
      }
    }
  }
  return changed;
}

/** Folds the server's extras into the device's. Returns true when something changed. */
export function foldExtras(ext: ExtrasSync, X: ExtrasBlob): boolean {
  const L = ext.extras;
  let changed = false;
  if (!L.scenes || typeof L.scenes !== 'object') L.scenes = {};
  for (const [id, s] of Object.entries(X.scenes)) {
    const mine = L.scenes[id];
    const win = mine ? betterScene(mine, s) : s;
    if (!mine || mine.first !== win.first || mine.level !== win.level) {
      L.scenes[id] = { first: win.first, level: win.level };
      changed = true;
    }
  }
  if (!Array.isArray(L.lessons)) L.lessons = [];
  for (const id of X.lessons) {
    if (!L.lessons.includes(id)) {
      L.lessons.push(id);
      changed = true;
    }
  }
  if (!L.badges || typeof L.badges !== 'object') L.badges = {};
  for (const [id, day] of Object.entries(X.badges)) {
    const mine = L.badges[id];
    if (mine === undefined || day < mine) {
      L.badges[id] = day;
      changed = true;
    }
  }
  const mine = normalizeCounts(L.dragonCounts);
  const sent = ext.sentCounts ? normalizeCounts(ext.sentCounts) : null;
  const next = X.counts.map((total, i) => (sent ? total + Math.max(0, (mine[i] as number) - (sent[i] as number)) : Math.max(total, mine[i] as number)));
  if (JSON.stringify(next) !== JSON.stringify(L.dragonCounts)) {
    L.dragonCounts = next;
    changed = true;
  }
  if (JSON.stringify(X.counts) !== JSON.stringify(L.syncedCounts)) {
    L.syncedCounts = [...X.counts];
    changed = true;
  }
  return foldPrefs(L, X) || changed;
}
