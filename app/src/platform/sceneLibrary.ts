// The scene library: the bundled pictures, the online list, and the offline cache of the pictures a player saved.
// Every dependency is optional: with no caches, storage or network it still serves the bundled scenes.
import {
  BUNDLED_BASE, CACHE_NAME, KEY_CACHED, KEY_RECENT, KEY_REMOTE, MANIFEST_FILE, MAX_BYTES, MAX_PREFETCH_PER_LAUNCH,
  clearSceneLocalData, mergeLibrary, parseManifest, pickSceneId, pushRecent, type LibraryScene, type Scene,
} from './scenes';

export interface LibraryDeps {
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } | null;
  caches?: CacheStorage | null;
  bundledBase?: string;
  /** Absolute base URL of the online art (ends with '/'), or null. */
  remoteBase?: string | null;
  /** True when the device is online (defaults to the browser's own report). Offline play sees only bundled and saved pictures. */
  online?: () => boolean;
  subtle?: SubtleCrypto | null;
}

export interface SceneLibrary {
  loadBundled(): Promise<Scene[]>;
  syncRemote(): Promise<LibraryScene[]>;
  prefetch(limit?: number): Promise<number>;
  /** Keeps a copy of an online picture on this device (the player tapped Save), so it also shows offline. */
  download(scene: LibraryScene): Promise<boolean>;
  isSaved(id: string): boolean;
  urlFor(scene: LibraryScene): Promise<string | null>;
  pick(random?: () => number): LibraryScene | null;
  markShown(id: string): void;
  available(): LibraryScene[];
  missing(): LibraryScene[];
  all(): LibraryScene[];
  clearLocal(): Promise<void>;
}

interface Ctx {
  deps: LibraryDeps;
  bundled: Scene[];
  remote: Scene[];
  objectUrls: Map<string, string>;
}

function read<T>(c: Ctx, k: string, fallback: T): T {
  try {
    const v = c.deps.storage?.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(c: Ctx, k: string, v: unknown): void {
  try {
    c.deps.storage?.setItem(k, JSON.stringify(v));
  } catch {
    /* quota or private mode: fine */
  }
}

const online = (c: Ctx): boolean => (c.deps.online ? c.deps.online() : typeof navigator === 'undefined' || navigator.onLine !== false);
const cachedIds = (c: Ctx): Set<string> => new Set(read<string[]>(c, KEY_CACHED, []));
const all = (c: Ctx): LibraryScene[] => mergeLibrary(c.bundled, c.remote);
const missing = (c: Ctx): LibraryScene[] => {
  const have = cachedIds(c);
  return all(c).filter((s) => s.source === 'remote' && !have.has(s.id));
};
const available = (c: Ctx): LibraryScene[] => {
  const have = cachedIds(c);
  return all(c).filter((s) => s.source === 'bundled' || have.has(s.id));
};

async function openCache(c: Ctx): Promise<Cache | null> {
  try {
    return c.deps.caches ? await c.deps.caches.open(CACHE_NAME) : null;
  } catch {
    return null;
  }
}

/** Gives a fetch a time limit, so a connection that hangs does not leave Save or the Scrapbook waiting for minutes. */
function within(ms: number): RequestInit {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(ms) } : {};
}

async function loadBundled(c: Ctx): Promise<Scene[]> {
  try {
    const res = await c.deps.fetchImpl((c.deps.bundledBase ?? BUNDLED_BASE) + MANIFEST_FILE, within(10_000));
    if (res.ok) c.bundled = parseManifest(await res.json());
  } catch {
    /* offline and never cached: no scenes, no reveal */
  }
  c.remote = parseManifest(read(c, KEY_REMOTE, null));
  return c.bundled;
}

async function syncRemote(c: Ctx): Promise<LibraryScene[]> {
  const base = c.deps.remoteBase;
  if (!base) return [];
  try {
    const res = await c.deps.fetchImpl(base + MANIFEST_FILE, { cache: 'no-store', ...within(10_000) });
    if (!res.ok) return [];
    const list = parseManifest(await res.json());
    if (list.length) {
      c.remote = list;
      write(c, KEY_REMOTE, { schema: 1, scenes: list });
    }
  } catch {
    /* offline: keep the last good copy */
  }
  return missing(c);
}

async function sha256Hex(c: Ctx, buf: ArrayBuffer): Promise<string | null> {
  if (!c.deps.subtle) return null;
  const d = await c.deps.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function download(c: Ctx, scene: LibraryScene): Promise<boolean> {
  const base = c.deps.remoteBase;
  if (!base || scene.source !== 'remote') return false;
  const cache = await openCache(c);
  if (!cache) return false; // no offline storage: do not offer scenes we cannot keep
  try {
    const res = await c.deps.fetchImpl(base + scene.file, within(20_000));
    if (!res.ok) return false;
    const buf = await res.clone().arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return false;
    if (scene.sha256) {
      const h = await sha256Hex(c, buf);
      if (h && h !== scene.sha256) return false;
    }
    await cache.put(base + scene.file, res);
    const have = cachedIds(c);
    have.add(scene.id);
    write(c, KEY_CACHED, [...have]);
    return true;
  } catch {
    return false;
  }
}

async function urlFor(c: Ctx, scene: LibraryScene): Promise<string | null> {
  if (scene.source === 'bundled') return (c.deps.bundledBase ?? BUNDLED_BASE) + scene.file;
  const known = c.objectUrls.get(scene.id);
  if (known) return known;
  const cache = await openCache(c);
  const hit = cache && cachedIds(c).has(scene.id) ? await cache.match((c.deps.remoteBase ?? '') + scene.file) : null;
  if (!hit) return online(c) && c.deps.remoteBase ? c.deps.remoteBase + scene.file : null; // not saved: loaded online, not kept
  const url = URL.createObjectURL(await hit.blob());
  c.objectUrls.set(scene.id, url);
  return url;
}

async function clearLocal(c: Ctx): Promise<void> {
  c.remote = [];
  for (const url of c.objectUrls.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* not a browser object URL */
    }
  }
  c.objectUrls.clear();
  await clearSceneLocalData({ storage: c.deps.storage ?? undefined, caches: c.deps.caches ?? undefined });
}

export function createSceneLibrary(deps: LibraryDeps): SceneLibrary {
  const c: Ctx = { deps, bundled: [], remote: [], objectUrls: new Map() };
  return {
    loadBundled: () => loadBundled(c),
    syncRemote: () => syncRemote(c),
    async prefetch(limit = MAX_PREFETCH_PER_LAUNCH) {
      let got = 0;
      for (const s of missing(c).slice(0, limit)) if (await download(c, s)) got++;
      return got;
    },
    download: (scene) => download(c, scene),
    isSaved: (id) => cachedIds(c).has(id),
    urlFor: (scene) => urlFor(c, scene),
    pick(random = Math.random) {
      const list = online(c) ? all(c) : available(c); // offline: the bundled pictures and the ones the player saved
      const id = pickSceneId(list.map((s) => s.id), read<string[]>(c, KEY_RECENT, []), random);
      return list.find((s) => s.id === id) ?? null;
    },
    markShown: (id) => write(c, KEY_RECENT, pushRecent(read<string[]>(c, KEY_RECENT, []), id)),
    available: () => available(c),
    missing: () => missing(c),
    all: () => all(c),
    clearLocal: () => clearLocal(c),
  };
}
