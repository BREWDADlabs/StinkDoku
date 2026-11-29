// Client API configuration.
//
// Web: the API is same-origin under /api/v1.
// Native (Capacitor): the app runs on `capacitor://localhost` / `https://localhost`,
// so the API base must be absolute. A debug override can be stored under the
// `stinky-api-base` key (set directly by developers; the Settings field is only on a local web dev server) to
// point at a local `wrangler dev --ip 0.0.0.0`; it goes through the storage
// adapter, so on native it lives in Preferences.

import { storage } from './storage.js';
import { nativeBuild } from './native.js';

export const VERSION = '1.0.0';
// Build number shown in Settings and in feedback emails. It is the real native build
// (iOS CFBundleVersion / Android versionCode), filled in at boot by `loadBuild()`;
// on the web there is no build number, so it stays ''.
export let BUILD = '';
export async function loadBuild() {
  BUILD = await nativeBuild();
  return BUILD;
}

const PRIMARY_ORIGIN = 'https://play.stinkdoku.com';

// The game is live at https://play.stinkdoku.com (a Cloudflare custom domain on
// the same Worker) — it is the primary API base. The workers.dev host is kept as
// a GET-only fallback for native apps (tasks 3.14/3.18); it must be the **BREWD
// account** host, so it serves the same Worker (assets + API) as the custom
// domain. Do not point this at the older `stinkydragons` subdomain: that is a
// different account's Worker which still serves the old v5 game and has no API.
export const FALLBACK_ORIGIN = 'https://stinky-dragons.randy-a03.workers.dev';

// Public-facing game URL used as the share-sheet link.
export const PUBLIC_URL = 'https://play.stinkdoku.com';

export const PRIMARY_API_BASE = `${PRIMARY_ORIGIN}/api/v1`;
export const FALLBACK_API_BASE = `${FALLBACK_ORIGIN}/api/v1`;

const OVERRIDE_KEY = 'stinky-api-base';

export const IS_NATIVE = typeof window !== 'undefined'
  && Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

function readOverride() {
  // The adapter falls back to localStorage until `storage.init()` runs, so this
  // is unchanged on the web; on native it sees the Preferences value once the
  // adapter is ready (see `refreshApiBase()`).
  return storage.get(OVERRIDE_KEY) || null;
}

function resolveBase() {
  if (!IS_NATIVE) return '/api/v1';
  return readOverride() || PRIMARY_API_BASE;
}

function wsFrom(base) {
  if (base.startsWith('http')) return base.replace(/^http/, 'ws');
  const origin = typeof location !== 'undefined' ? location.origin : 'http://localhost';
  return `${origin.replace(/^http/, 'ws')}${base}`;
}

// Live bindings — importers see the new value after `refreshApiBase()`.
export let API_BASE = resolveBase();
export let WS_BASE = wsFrom(API_BASE);

// Re-resolve after `await storage.init()`: on native the override lives in
// Preferences, which the adapter only knows about once it has loaded.
export function refreshApiBase() {
  API_BASE = resolveBase();
  WS_BASE = wsFrom(API_BASE);
  return API_BASE;
}


