// Storage adapter.
//
// One synchronous key/value façade for everything the game persists. On native
// the backing store is @capacitor/preferences (it survives iOS/Android WebView
// storage eviction); on the web it is localStorage. Reads and writes always hit
// an in-memory cache synchronously and the backing store is written through
// asynchronously, so the existing synchronous call sites (settings, progress,
// device credentials, the API-base override) keep working unchanged.
//
// `await storage.init()` must run once at boot, before any read that matters.
// Before init(), `get()` falls back to localStorage so module-load-time reads
// (e.g. `config.js` resolving the API base) behave exactly as they did on web.

import * as native from './native.js';

// The keys the adapter owns and loads into memory at boot.
export const KEYS = [
  'stinky-dragons-v2',
  'stinky-dragons-settings-v2',
  'stinky-seen-how',
  'stinky-synced',         // set once this device is linked / signed in for sync (stops the win-sheet nudge)
  'stinky-dragons-device-v1',
  'stinky-api-base',
  'stinky-sudoku-testing', // device-local Daily Sudoku tester switch (never synced)
  'stinky-sudoku-v1',      // device-local Daily Sudoku saves/times (never synced)
];

const MANAGED = new Set(KEYS);
const cache = new Map();
let ready = false;

// "Native" means the Capacitor Preferences plugin is reachable, which is true
// exactly when the app runs inside the native shell. Checked per call (not once
// at import) so a late-injected bridge still works.
function usePreferences() {
  return native.hasPlugin('Preferences');
}

function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable — keep the cached copy only */
  }
}

function lsRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function isReady() {
  return ready;
}

// Synchronous read. Returns `null` when absent, like `localStorage.getItem`.
export function get(key) {
  if (cache.has(key)) return cache.get(key);
  // Before init() the cache is cold, so fall back to localStorage. After init()
  // only the managed keys are authoritative; anything else stays on localStorage.
  if (!ready || !MANAGED.has(key)) return lsGet(key);
  return null;
}

export function set(key, value) {
  const text = String(value);
  cache.set(key, text);
  if (usePreferences()) native.prefs.set(key, text).catch(() => {});
  else lsSet(key, text);
}

export function remove(key) {
  cache.delete(key);
  if (usePreferences()) native.prefs.remove(key).catch(() => {});
  else lsRemove(key);
}

// Wipes every managed key (device credentials, progress, settings, the how-to
// flag and the API-base override) from both the cache and the backing store.
// Used by "Delete my data" for a full local reset.
export function clear() {
  for (const key of KEYS) {
    cache.delete(key);
    if (usePreferences()) native.prefs.remove(key).catch(() => {});
    else lsRemove(key);
  }
}

// Loads the managed keys into the cache. On native the first run copies any
// existing localStorage values into Preferences (non-destructive, one time).
export async function init() {
  if (ready) return;
  if (usePreferences()) {
    const stored = new Map();
    for (const key of KEYS) {
      const value = await native.prefs.get(key);
      if (typeof value === 'string') stored.set(key, value);
    }
    if (stored.size === 0) {
      // Preferences is empty — migrate the WebView's localStorage if it has data.
      for (const key of KEYS) {
        const value = lsGet(key);
        if (value === null) continue;
        stored.set(key, value);
        try {
          await native.prefs.set(key, value);
        } catch {
          /* keep the cached copy even if the write fails */
        }
      }
    }
    for (const [key, value] of stored) cache.set(key, value);
  } else {
    for (const key of KEYS) {
      const value = lsGet(key);
      if (value !== null) cache.set(key, value);
    }
  }
  ready = true;
}

export const storage = { init, get, set, remove, clear, isReady, KEYS };
