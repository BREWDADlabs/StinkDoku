// Storage adapter: one synchronous key/value facade for everything the
// game persists. On native the backing store is Capacitor Preferences (it survives WebView storage
// eviction); on the web it is localStorage. Reads and writes hit an in-memory cache synchronously and
// the backing store is written through asynchronously. `await storage.init()` must run once at boot,
// before any read that matters. Before init(), get() falls back to localStorage.
import { hasPlugin, prefs } from './native';
import { isCopied, readCopy, scheduleCopy, writeCopyNow } from './saveBackup';

/**
 * The keys the adapter owns and loads into memory at boot. The names are fixed: players' devices already hold data
 * under them, some written by the old client (test/legacy).
 */
export const KEYS: readonly string[] = [
  'stinky-dragons-v2',
  'stinky-dragons-settings-v2',
  'stinky-seen-how',
  'stinky-synced', // set once this device is linked / signed in for sync
  'stinky-dragons-device-v1',
  'stinky-identity-lost', // set while the server no longer knows this device and no new identity has been registered yet
  'stinky-api-base',
  // The two keys of the daily 9x9 number puzzle that earlier versions offered behind a tester-only switch (off by
  // default). This version has no such screen. The keys stay listed while a device may still hold them, so that
  // "Delete my data" removes them; nothing else reads or writes them.
  'stinky-sudoku-testing', // the tester switch
  'stinky-sudoku-v1', // that puzzle's saves
  'stinky-dragons-extra-v1', // this client's own local data, which the old client never reads
  'stinky-dragons-v2-backup', // one copy of the old client's save, made before this client's first write
  'stinky-dragons-v2-corrupt', // unreadable saved text kept for recovery
  'stinky-dragons-settings-v2-corrupt',
  'stinky-dragons-device-v1-corrupt',
  'stinky-dragons-extra-v1-corrupt',
  'stinky-dragons-parked-v1', // the solo game set aside while a friend match is played (Friends Live)
  'stinky-dragons-parked-v1-corrupt', // an unreadable parked game kept for recovery
  'stinky-friends-live', // the tester-menu switch for Friends Live (device-local, off by default)
  'stinky-dragons-parked-v1-stale', // a parked game that was older than the normal save, kept instead of restored
  'stinky-dragons-epoch-v1', // changes whenever this device's save is reset or deleted, so an older tab can tell
];

/** The key that holds the reset epoch: a token that changes on every local Reset progress and Delete my data. */
export const EPOCH_KEY = 'stinky-dragons-epoch-v1';

export const PARKED_KEY = 'stinky-dragons-parked-v1';
export const PARKED_CORRUPT_KEY = 'stinky-dragons-parked-v1-corrupt';
export const PARKED_STALE_KEY = 'stinky-dragons-parked-v1-stale';

const MANAGED = new Set(KEYS);
const cache = new Map<string, string>();
let ready = false;
let readFailed = false;

// "Native" means the Preferences plugin is reachable. Checked per call so a late-injected bridge still works.
const usePreferences = (): boolean => hasPlugin('Preferences');

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** False when the browser refused the write (a full device throws QuotaExceededError); the cached copy stays. */
function lsSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

// One notice per failure episode: the first failed write tells the listeners, and the next stored write ends the episode.
let failing = false;
const errorListeners = new Set<() => void>();
/** Called once when writes start failing (not again until a write has gone through). Returns the unsubscribe. */
export function onSaveError(cb: () => void): () => void {
  errorListeners.add(cb);
  return () => void errorListeners.delete(cb);
}
function noteWrite(ok: boolean): void {
  if (ok) {
    failing = false;
    return;
  }
  if (failing) return;
  failing = true;
  for (const cb of errorListeners) cb();
}

function lsRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export const isReady = (): boolean => ready;

/** Synchronous read. Returns null when absent, like localStorage.getItem. */
export function get(key: string): string | null {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  // Before init() the cache is cold, so fall back to localStorage. After init() only the managed keys are authoritative.
  if (!ready || !MANAGED.has(key)) return lsGet(key);
  return null;
}

/** Stores the value. False when the device refused it (full): it is still kept in memory for this session. */
export function set(key: string, value: unknown): boolean {
  const text = String(value);
  cache.set(key, text);
  let ok = true;
  if (usePreferences()) {
    if (!readFailed) void prefs.set(key, text).then(() => noteWrite(true), () => noteWrite(false));
  } else {
    ok = lsSet(key, text);
    noteWrite(ok);
  }
  if (isCopied(key) && !readFailed) scheduleCopy(() => cache.entries());
  return ok;
}

export function remove(key: string): void {
  cache.delete(key);
  if (usePreferences()) {
    if (!readFailed) void prefs.remove(key).catch(() => undefined);
  } else lsRemove(key);
  if (isCopied(key) && !readFailed) scheduleCopy(() => cache.entries());
}

/**
 * A synchronous read that sees what another tab has stored since this one last wrote. On the web that is localStorage
 * itself; in the apps there is one process, so the cache is the truth.
 */
export function getFresh(key: string): string | null {
  if (usePreferences()) return get(key);
  try {
    // A key that another tab removed reads as null here; it must not come back from this tab's cache.
    return localStorage.getItem(key);
  } catch {
    return get(key); // storage unreadable: the cached copy is all there is
  }
}

/** Stores a new reset epoch (a token that was never used before) and returns it. */
export function bumpEpoch(): string {
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  set(EPOCH_KEY, token);
  return token;
}

/** Reads a key from the backing store itself, not the cache (another tab may have written it since boot). */
export async function readBacking(key: string): Promise<string | null> {
  if (usePreferences()) return prefs.get(key).catch(() => null);
  return lsGet(key);
}

/** After a checked write or remove: the cache shows what the backing store really holds. */
async function settle(key: string): Promise<string | null> {
  const stored = await readBacking(key);
  if (stored === null) cache.delete(key);
  else cache.set(key, stored);
  return stored;
}

/**
 * A write that reports the truth: the value is stored, read back from the backing store and compared.
 * False when it threw (a full disk throws QuotaExceededError), did nothing, or stored something else.
 * Like every write, it does nothing before init() has finished.
 */
export async function setChecked(key: string, value: string): Promise<boolean> {
  if (!ready) return false;
  try {
    if (usePreferences()) await prefs.set(key, value);
    else localStorage.setItem(key, value);
  } catch {
    /* the read-back below decides */
  }
  return (await settle(key)) === value;
}

/** Removes a key and checks that it is gone from the backing store. */
export async function removeChecked(key: string): Promise<boolean> {
  if (!ready) return false;
  try {
    if (usePreferences()) await prefs.remove(key);
    else localStorage.removeItem(key);
  } catch {
    /* the read-back below decides */
  }
  return (await settle(key)) === null;
}

/**
 * Wipes every managed key from the cache and the backing store ("Delete my data"). The emptied Android backup copy is
 * written at once, so a reinstall right after cannot bring the deleted save back from this phone's copy.
 */
export function clear(): void {
  for (const key of KEYS) remove(key);
  bumpEpoch(); // an older tab sees that everything was deleted and does not write its copy back
  writeCopyNow(() => cache.entries());
}

/** One Preferences read, tried twice; a failure after that stops all Preferences writes for this run. */
async function readOnce(key: string): Promise<string | null> {
  for (let i = 0; i < 2; i++) {
    try {
      return await prefs.getChecked(key);
    } catch {
      /* try again once */
    }
  }
  readFailed = true;
  return null;
}

async function loadNative(): Promise<void> {
  const stored = new Map<string, string>();
  for (const key of KEYS) {
    const value = await readOnce(key);
    if (typeof value === 'string') stored.set(key, value);
  }
  // A read that failed is not an empty phone: keep what was read, change nothing in Preferences this run.
  if (readFailed) {
    for (const [key, value] of stored) cache.set(key, value);
    return;
  }
  if (stored.size === 0) {
    // Preferences is empty: copy the WebView's localStorage once (non-destructive).
    for (const key of KEYS) {
      const value = lsGet(key);
      if (value === null) continue;
      stored.set(key, value);
      try {
        await prefs.set(key, value);
      } catch {
        /* keep the cached copy even if the write fails */
      }
    }
  }
  if (stored.size === 0) {
    // Still nothing: a new phone or a reinstall. On Android the backed-up copy of the save brings the progress back
    // (without the server credential: this phone registers as a new device).
    for (const [key, value] of Object.entries((await readCopy()) ?? {})) {
      if (!MANAGED.has(key)) continue;
      stored.set(key, value);
      try {
        await prefs.set(key, value);
      } catch {
        /* keep the cached copy even if the write fails */
      }
    }
  }
  for (const [key, value] of stored) cache.set(key, value);
}

/** Loads the managed keys into the cache. On native the first run copies existing localStorage values into Preferences. */
export async function init(): Promise<void> {
  if (ready) return;
  if (usePreferences()) {
    await loadNative();
  } else {
    for (const key of KEYS) {
      const value = lsGet(key);
      if (value !== null) cache.set(key, value);
    }
  }
  ready = true;
}

export const storage = { init, get, getFresh, bumpEpoch, onSaveError, set, remove, clear, isReady, KEYS, readBacking, setChecked, removeChecked };
