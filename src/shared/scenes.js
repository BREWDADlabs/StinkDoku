// Post-win picture reveal — scene library + pure layout math.
//
// A scene is ONE complete illustration. After a win the board's n×n tiles flip, in a freshly
// shuffled, staggered order, to show the matching slice of that one image. Nothing is pre-cut:
// the slices are computed from the current board geometry, so any grid size (5×5 … 9×9 and beyond) and any
// image aspect ratio work, and the picture is never stretched (it is scaled to COVER the board and
// centred; a slightly non-square image loses a thin strip at the edges, never its proportions).
//
// New scenes need no app update: the app ships a bundled manifest + images (offline), and on launch
// merges <origin>/scenes/manifest.json — entries it has not seen are downloaded in the background,
// verified (sha256), kept in the Cache Storage and become eligible once they are on the device.
// The bundled scenes come from the art repository (`npm run art`); later ones are uploaded
// through the Worker (src/worker/scene-upload.js).

export const BUNDLED_BASE = 'scenes/';
export const MANIFEST_FILE = 'manifest.json';
export const CACHE_NAME = 'stinky-scenes-v1';
export const KEY_REMOTE = 'stinky-scenes-remote';   // last good remote manifest (JSON)
export const KEY_CACHED = 'stinky-scenes-cached';   // ids whose image is in the Cache Storage
export const KEY_RECENT = 'stinky-scenes-recent';   // most recent scene ids shown (oldest first)
export const SCENE_LOCAL_KEYS = [KEY_REMOTE, KEY_CACHED, KEY_RECENT];

/**
 * Forget which scenes this device downloaded or recently showed, and delete the
 * extra-scene cache (`stinky-scenes-v1`). The app-shell cache (`stinky-dragons-*`)
 * is left alone, so the installed game and its bundled pictures still open offline.
 */
export async function clearSceneLocalData({ storage, caches } = {}) {
  if (storage && typeof storage.removeItem === 'function') {
    for (const key of SCENE_LOCAL_KEYS) {
      try { storage.removeItem(key); } catch { /* private mode or a missing key */ }
    }
  }
  if (caches && typeof caches.delete === 'function') {
    try { await caches.delete(CACHE_NAME); } catch { /* Cache Storage unavailable */ }
  }
}

export const MAX_SCENES = 500;
export const MAX_BYTES = 1_500_000;                 // per image; anything bigger is ignored
export const MAX_PREFETCH_PER_LAUNCH = 3;

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILE_RE = /^[a-z0-9]+(-[a-z0-9]+)*\.(webp|png|jpg|jpeg)$/;

/** A manifest entry is only trusted if it is plain data pointing at a plain file name in /scenes/. */
export function validScene(s) {
  return Boolean(s && typeof s === 'object'
    && typeof s.id === 'string' && ID_RE.test(s.id)
    && typeof s.file === 'string' && FILE_RE.test(s.file)
    && Number.isFinite(s.w) && Number.isFinite(s.h) && s.w >= 64 && s.h >= 64 && s.w <= 4096 && s.h <= 4096
    && typeof s.alt === 'string' && s.alt.length >= 10 && s.alt.length <= 300
    && (s.bytes === undefined || (Number.isFinite(s.bytes) && s.bytes > 0 && s.bytes <= MAX_BYTES))
    && (s.sha256 === undefined || (typeof s.sha256 === 'string' && /^[0-9a-f]{64}$/.test(s.sha256))));
}

/** Optional entry `tags` (additive: old clients ignore them). Up to 8 short lowercase strings; anything else is dropped. */
function cleanTags(tags) {
  if (!Array.isArray(tags)) return undefined;
  const out = tags.filter(t => typeof t === 'string' && /^[a-z0-9][a-z0-9 -]{0,23}$/.test(t)).slice(0, 8);
  return out.length ? out : undefined;
}

/** Parse + filter a manifest (bundled or remote). Never throws; unknown/invalid entries are dropped. */
export function parseManifest(raw) {
  let m = raw;
  if (typeof raw === 'string') { try { m = JSON.parse(raw); } catch { return []; } }
  const list = m && Array.isArray(m.scenes) ? m.scenes : [];
  const seen = new Set();
  const out = [];
  for (const s of list.slice(0, MAX_SCENES)) {
    if (!validScene(s) || seen.has(s.id)) continue;
    seen.add(s.id);
    const tags = cleanTags(s.tags);
    out.push({ id: s.id, name: String(s.name || s.id).slice(0, 80), alt: s.alt, file: s.file, w: s.w, h: s.h, bytes: s.bytes, sha256: s.sha256, ...(tags ? { tags } : {}) });
  }
  return out;
}

/**
 * Library = bundled scenes (always available, shipped in the app) + remote-only scenes. A remote entry
 * whose id is bundled only refreshes the text (alt/name); the bundled image always wins.
 * @returns {Array<scene & {source:'bundled'|'remote'}>}
 */
export function mergeLibrary(bundled, remote) {
  const byId = new Map();
  for (const s of bundled) byId.set(s.id, { ...s, source: 'bundled' });
  for (const s of remote) {
    const have = byId.get(s.id);
    if (have) byId.set(s.id, { ...have, name: s.name, alt: s.alt });
    else byId.set(s.id, { ...s, source: 'remote' });
  }
  return [...byId.values()];
}

/**
 * Choose a scene so the same picture never shows twice in a row, and not again until about half the
 * available library has been seen (never closer than the previous scene when more than one exists).
 * @param ids available scene ids; @param recent ids shown so far, oldest first; @param random () => [0,1)
 */
export function pickSceneId(ids, recent = [], random = Math.random) {
  const n = ids.length;
  if (n === 0) return null;
  if (n === 1) return ids[0];
  const window = Math.max(1, Math.min(Math.floor(n / 2), n - 1));
  const banned = new Set(recent.slice(-window));
  let pool = ids.filter(id => !banned.has(id));
  if (pool.length === 0) pool = ids.filter(id => id !== recent[recent.length - 1]);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

/** Push an id onto the recent list, bounded so storage stays tiny. */
export function pushRecent(recent, id, keep = 40) {
  const next = recent.filter(x => x !== id);
  next.push(id);
  return next.slice(-keep);
}

/** Fisher–Yates shuffle of 0..count-1 — a fresh order every call. */
export function shuffledOrder(count, random = Math.random) {
  const a = Array.from({ length: count }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const FLIP_MS = 560;
export const STAGGER_TOTAL_MS = 1900;   // first flip start -> last flip start
export const STAGGER_MAX_MS = 70;       // per tile cap so a 5×5 board is not slow

/** Start delay (ms) of each tile index for a given shuffled order: order[k] starts at k*step. */
export function staggerDelays(order, totalMs = STAGGER_TOTAL_MS, maxStep = STAGGER_MAX_MS) {
  const count = order.length;
  const step = count > 1 ? Math.min(maxStep, totalMs / (count - 1)) : 0;
  const delays = Array(count).fill(0);
  order.forEach((tileIndex, k) => { delays[tileIndex] = Math.round(k * step); });
  return delays;
}

/** Total time from the start of the animation to the last tile finishing its flip. */
export function revealDuration(order, totalMs = STAGGER_TOTAL_MS, maxStep = STAGGER_MAX_MS) {
  const d = staggerDelays(order, totalMs, maxStep);
  return Math.max(0, ...d) + FLIP_MS;
}

/**
 * Scale an image to COVER a board of boardW×boardH and centre it (no stretching).
 * @returns {{w:number,h:number,x:number,y:number}} drawn size and the offset of its top-left corner
 *          relative to the board's top-left (x,y <= 0 when the image overflows).
 */
export function coverLayout(boardW, boardH, imgW, imgH) {
  const s = Math.max(boardW / imgW, boardH / imgH);
  const w = imgW * s, h = imgH * s;
  return { w, h, x: (boardW - w) / 2, y: (boardH - h) / 2 };
}

/**
 * CSS background for ONE tile: the same image drawn at the board's size, shifted so this tile shows its
 * own slice. `bleed` extends the face past the tile on every side (to cover the grid gap while tiles are
 * mid-flip, so no seam shows); the slice stays aligned because the shift accounts for it.
 * @param tile {x,y,w,h} tile rect relative to the board
 */
export function tileBackground(layout, tile, bleed = 0) {
  const fx = tile.x - bleed, fy = tile.y - bleed;
  return {
    size: `${round(layout.w)}px ${round(layout.h)}px`,
    position: `${round(layout.x - fx)}px ${round(layout.y - fy)}px`,
    width: round(tile.w + bleed * 2), height: round(tile.h + bleed * 2),
  };
}
const round = v => Math.round(v * 100) / 100;

/** Pure description of a reveal for an n×n board: how many tiles and their flip delays. */
export function planReveal(n, random = Math.random) {
  const order = shuffledOrder(n * n, random);
  return { order, delays: staggerDelays(order), duration: revealDuration(order) };
}

// ---- Library with offline cache + background streaming --------------------------------------------
/**
 * @param deps { fetchImpl, storage, caches, bundledBase, remoteBase, subtle, now }
 *   storage: { getItem, setItem }; caches: CacheStorage or null; remoteBase: absolute '<origin>/scenes/' or null.
 * Everything is optional-safe: if caches/storage/fetch are missing the library still serves the bundled scenes.
 */
export function createSceneLibrary(deps) {
  const { fetchImpl, storage, caches: cacheStorage, bundledBase = BUNDLED_BASE, remoteBase = null, subtle = null } = deps;
  let bundled = [];
  let remote = [];
  const objectUrls = new Map();

  const read = (k, fallback) => { try { const v = storage && storage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
  const write = (k, v) => { try { storage && storage.setItem(k, JSON.stringify(v)); } catch { /* quota/private mode: fine */ } };
  const cachedIds = () => new Set(read(KEY_CACHED, []));

  async function openCache() { try { return cacheStorage ? await cacheStorage.open(CACHE_NAME) : null; } catch { return null; } }

  async function loadBundled() {
    try {
      const res = await fetchImpl(bundledBase + MANIFEST_FILE);
      if (res.ok) bundled = parseManifest(await res.json());
    } catch { /* offline + never cached: no scenes, no reveal */ }
    remote = parseManifest(read(KEY_REMOTE, null));
    return bundled;
  }

  /** Fetch the live manifest (best effort, never throws). Returns the list of remote-only scenes. */
  async function syncRemote() {
    if (!remoteBase) return [];
    try {
      const res = await fetchImpl(remoteBase + MANIFEST_FILE, { cache: 'no-store' });
      if (!res.ok) return [];
      const list = parseManifest(await res.json());
      if (list.length) { remote = list; write(KEY_REMOTE, { schema: 1, scenes: list }); }
    } catch { /* offline: keep the last good copy */ }
    return missing();
  }

  const all = () => mergeLibrary(bundled, remote);
  /** Remote-only scenes whose image is not on the device yet. */
  const missing = () => { const have = cachedIds(); return all().filter(s => s.source === 'remote' && !have.has(s.id)); };
  /** Scenes the player may be shown right now (works offline). */
  const available = () => { const have = cachedIds(); return all().filter(s => s.source === 'bundled' || have.has(s.id)); };

  async function sha256Hex(buf) {
    if (!subtle) return null;
    const d = await subtle.digest('SHA-256', buf);
    return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /** Download one remote scene into the Cache Storage (verified). Returns true when it is now available. */
  async function download(scene) {
    if (!remoteBase || scene.source !== 'remote') return false;
    const cache = await openCache();
    if (!cache) return false; // no offline storage -> do not offer scenes we cannot keep
    try {
      const res = await fetchImpl(remoteBase + scene.file);
      if (!res.ok) return false;
      const buf = await res.clone().arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return false;
      if (scene.sha256) { const h = await sha256Hex(buf); if (h && h !== scene.sha256) return false; }
      await cache.put(remoteBase + scene.file, res);
      const have = cachedIds(); have.add(scene.id); write(KEY_CACHED, [...have]);
      return true;
    } catch { return false; }
  }

  /** Background streaming: grab a few new scenes per launch, one at a time. */
  async function prefetch(limit = MAX_PREFETCH_PER_LAUNCH) {
    let got = 0;
    for (const s of missing().slice(0, limit)) if (await download(s)) got++;
    return got;
  }

  /** A URL the page can paint with: the bundled file, or an object URL for a downloaded scene. */
  async function urlFor(scene) {
    if (scene.source === 'bundled') return bundledBase + scene.file;
    if (objectUrls.has(scene.id)) return objectUrls.get(scene.id);
    const cache = await openCache();
    const hit = cache ? await cache.match(remoteBase + scene.file) : null;
    if (!hit) return null;
    const url = URL.createObjectURL(await hit.blob());
    objectUrls.set(scene.id, url);
    return url;
  }

  /** Pick the next scene (no immediate repeats). Does not record it — call markShown() when it is shown. */
  function pick(random = Math.random) {
    const list = available();
    const id = pickSceneId(list.map(s => s.id), read(KEY_RECENT, []), random);
    return list.find(s => s.id === id) || null;
  }
  const markShown = id => write(KEY_RECENT, pushRecent(read(KEY_RECENT, []), id));

  async function clearLocal() {
    remote = [];
    for (const url of objectUrls.values()) {
      try { URL.revokeObjectURL(url); } catch { /* not a browser object URL */ }
    }
    objectUrls.clear();
    await clearSceneLocalData({ storage, caches: cacheStorage });
  }

  return { loadBundled, syncRemote, prefetch, download, urlFor, pick, markShown, available, missing, all, clearLocal };
}
