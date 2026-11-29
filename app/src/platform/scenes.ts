// Post-win picture reveal: the scene manifest rules and the pure layout math.
// A scene is ONE complete illustration. After a win the board's n x n tiles flip, in a freshly shuffled,
// staggered order, to show the matching slice of that one image. Nothing is pre-cut: the slices are computed
// from the board geometry, so any grid size and any image aspect ratio work, and the picture is never stretched
// (it is scaled to COVER the board and centered). New scenes need no app update: the app ships a bundled manifest
// and its first 10 images (what an offline player sees) and reads the full manifest online (AWS CloudFront). A picture
// that is not bundled is loaded when it is revealed and is not kept on the device, unless the player taps Save: then it
// is verified (sha256), kept in Cache Storage and shows offline too.
export const BUNDLED_BASE = 'scenes/';
export const MANIFEST_FILE = 'manifest.json';
export const CACHE_NAME = 'stinky-scenes-v1';
export const KEY_REMOTE = 'stinky-scenes-remote'; // last good remote manifest (JSON)
export const KEY_CACHED = 'stinky-scenes-cached'; // ids whose image is in the Cache Storage
export const KEY_RECENT = 'stinky-scenes-recent'; // most recent scene ids shown (oldest first)
export const SCENE_LOCAL_KEYS = [KEY_REMOTE, KEY_CACHED, KEY_RECENT];

export const MAX_SCENES = 500;
export const MAX_BYTES = 1_500_000; // per image; anything bigger is ignored
export const MAX_PREFETCH_PER_LAUNCH = 3;

export interface Scene {
  id: string;
  name: string;
  alt: string;
  file: string;
  w: number;
  h: number;
  bytes?: number;
  sha256?: string;
  /** Optional, additive: up to 8 short lowercase words. Old clients ignore it. */
  tags?: string[];
  /** Optional music file for this picture (an .m4a in the art bucket); streamed while the picture shows, never stored. */
  music?: string;
}
export type LibraryScene = Scene & { source: 'bundled' | 'remote' };

/** Forget which scenes this device downloaded or recently showed, and delete the extra-scene cache. The app-shell cache is left alone. */
export async function clearSceneLocalData(o: {
  storage?: { removeItem(key: string): void };
  caches?: { delete(name: string): Promise<boolean> };
} = {}): Promise<void> {
  if (o.storage && typeof o.storage.removeItem === 'function') {
    for (const key of SCENE_LOCAL_KEYS) {
      try {
        o.storage.removeItem(key);
      } catch {
        /* private mode or a missing key */
      }
    }
  }
  if (o.caches && typeof o.caches.delete === 'function') {
    try {
      await o.caches.delete(CACHE_NAME);
    } catch {
      /* Cache Storage unavailable */
    }
  }
}

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILE_RE = /^[a-z0-9]+(-[a-z0-9]+)*\.(webp|png|jpg|jpeg)$/;
const MUSIC_RE = /^[a-z0-9]+(-[a-z0-9]+)*\.m4a$/;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** A manifest entry is only trusted if it is plain data pointing at a plain file name in /scenes/. */
export function validScene(s: unknown): s is Scene {
  const x = s as Record<string, unknown> | null;
  return Boolean(
    x && typeof x === 'object' &&
      typeof x.id === 'string' && ID_RE.test(x.id) &&
      typeof x.file === 'string' && FILE_RE.test(x.file) &&
      num(x.w) && num(x.h) && x.w >= 64 && x.h >= 64 && x.w <= 4096 && x.h <= 4096 &&
      typeof x.alt === 'string' && x.alt.length >= 10 && x.alt.length <= 300 &&
      (x.bytes === undefined || (num(x.bytes) && x.bytes > 0 && x.bytes <= MAX_BYTES)) &&
      (x.sha256 === undefined || (typeof x.sha256 === 'string' && /^[0-9a-f]{64}$/.test(x.sha256))),
  );
}

function cleanTags(tags: unknown): string[] | undefined {
  if (!Array.isArray(tags)) return undefined;
  const out = tags.filter((t): t is string => typeof t === 'string' && /^[a-z0-9][a-z0-9 -]{0,23}$/.test(t)).slice(0, 8);
  return out.length ? out : undefined;
}

/** Parse and filter a manifest (bundled or remote). Never throws; unknown or invalid entries are dropped. */
export function parseManifest(raw: unknown): Scene[] {
  let m: unknown = raw;
  if (typeof raw === 'string') {
    try {
      m = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  const list = m && Array.isArray((m as { scenes?: unknown }).scenes) ? ((m as { scenes: unknown[] }).scenes) : [];
  const seen = new Set<string>();
  const out: Scene[] = [];
  for (const s of list.slice(0, MAX_SCENES)) {
    if (!validScene(s) || seen.has(s.id)) continue;
    seen.add(s.id);
    const tags = cleanTags((s as { tags?: unknown }).tags);
    const music = (s as { music?: unknown }).music;
    out.push({ id: s.id, name: String(s.name || s.id).slice(0, 80), alt: s.alt, file: s.file, w: s.w, h: s.h, bytes: s.bytes, sha256: s.sha256, ...(tags ? { tags } : {}), ...(typeof music === 'string' && MUSIC_RE.test(music) ? { music } : {}) });
  }
  return out;
}

/** Library = bundled scenes (always available) + remote-only scenes. A remote entry whose id is bundled only refreshes the text. */
export function mergeLibrary(bundled: Scene[], remote: Scene[]): LibraryScene[] {
  const byId = new Map<string, LibraryScene>();
  for (const s of bundled) byId.set(s.id, { ...s, source: 'bundled' });
  for (const s of remote) {
    const have = byId.get(s.id);
    if (have) byId.set(s.id, { ...have, name: s.name, alt: s.alt, ...(s.music ? { music: s.music } : {}) });
    else byId.set(s.id, { ...s, source: 'remote' });
  }
  return [...byId.values()];
}

/**
 * Choose a scene so the same picture never shows twice in a row, and not again until about half the available
 * library has been seen. `recent` is the ids shown so far, oldest first.
 */
export function pickSceneId(ids: string[], recent: string[] = [], random: () => number = Math.random): string | null {
  const n = ids.length;
  if (n === 0) return null;
  if (n === 1) return ids[0] as string;
  const window = Math.max(1, Math.min(Math.floor(n / 2), n - 1));
  const banned = new Set(recent.slice(-window));
  let pool = ids.filter((id) => !banned.has(id));
  if (pool.length === 0) pool = ids.filter((id) => id !== recent[recent.length - 1]);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] as string;
}

/** Push an id onto the recent list, bounded so storage stays tiny. */
export function pushRecent(recent: string[], id: string, keep = 40): string[] {
  const next = recent.filter((x) => x !== id);
  next.push(id);
  return next.slice(-keep);
}

/** Fisher-Yates shuffle of 0..count-1: a fresh order every call. */
export function shuffledOrder(count: number, random: () => number = Math.random): number[] {
  const a = Array.from({ length: count }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = a[i] as number;
    a[i] = a[j] as number;
    a[j] = tmp;
  }
  return a;
}

// Slow enough to see each square turn over: at 0.56 s a square, with a 5x5 board done in 2.2 s, the turning was too quick to follow.
export const FLIP_MS = 900;
export const STAGGER_TOTAL_MS = 2800; // first flip start -> last flip start
export const STAGGER_MAX_MS = 120; // per tile cap so a small board is not slow

/** Start delay (ms) of each tile index for a given shuffled order: order[k] starts at k * step. */
export function staggerDelays(order: number[], totalMs = STAGGER_TOTAL_MS, maxStep = STAGGER_MAX_MS): number[] {
  const count = order.length;
  const step = count > 1 ? Math.min(maxStep, totalMs / (count - 1)) : 0;
  const delays = Array<number>(count).fill(0);
  order.forEach((tileIndex, k) => {
    delays[tileIndex] = Math.round(k * step);
  });
  return delays;
}

/** Total time from the start of the animation to the last tile finishing its flip. */
export function revealDuration(order: number[], totalMs = STAGGER_TOTAL_MS, maxStep = STAGGER_MAX_MS): number {
  return Math.max(0, ...staggerDelays(order, totalMs, maxStep)) + FLIP_MS;
}

/** Scale an image to COVER a board and center it (no stretching). x and y are <= 0 when the image overflows. */
export function coverLayout(boardW: number, boardH: number, imgW: number, imgH: number): { w: number; h: number; x: number; y: number } {
  const s = Math.max(boardW / imgW, boardH / imgH);
  const w = imgW * s;
  const h = imgH * s;
  return { w, h, x: (boardW - w) / 2, y: (boardH - h) / 2 };
}

const round = (v: number): number => Math.round(v * 100) / 100;

/**
 * CSS background for ONE tile: the same image drawn at the board's size, shifted so this tile shows its own slice.
 * `bleed` extends the face past the tile on every side (to cover the grid gap while tiles are mid-flip).
 */
export function tileBackground(
  layout: { w: number; h: number; x: number; y: number },
  tile: { x: number; y: number; w: number; h: number },
  bleed = 0,
): { size: string; position: string; width: number; height: number } {
  const fx = tile.x - bleed;
  const fy = tile.y - bleed;
  return {
    size: `${round(layout.w)}px ${round(layout.h)}px`,
    position: `${round(layout.x - fx)}px ${round(layout.y - fy)}px`,
    width: round(tile.w + bleed * 2),
    height: round(tile.h + bleed * 2),
  };
}

/** Pure description of a reveal for an n x n board: how many tiles and their flip delays. */
export function planReveal(n: number, random: () => number = Math.random): { order: number[]; delays: number[]; duration: number } {
  const order = shuffledOrder(n * n, random);
  return { order, delays: staggerDelays(order), duration: revealDuration(order) };
}
