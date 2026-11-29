// Client API configuration. Web: the API is same-origin under /api/v1.
// Native (Capacitor): the app runs on capacitor://localhost, so the API base must be absolute. A debug
// override under the `stinky-api-base` key can point a development build at a local `wrangler dev`. A shipped app
// never reads it, and clears one that an old tester build left behind, so it always talks to the real host.
import { nativeBuild } from './native';
import { storage } from './storage';

export const VERSION = '1.0.0';

/** The real native build (iOS CFBundleVersion / Android versionCode), filled in by loadBuild(); '' on the web. */
export let BUILD = '';
export async function loadBuild(): Promise<string> {
  BUILD = await nativeBuild();
  return BUILD;
}

/** The git SHA this bundle was built from (app/dist/version.json), or '' when it cannot be read. */
export async function loadSha(fetchImpl: typeof fetch = fetch): Promise<string> {
  try {
    const res = await fetchImpl('./version.json', { cache: 'no-store' });
    const body = (await res.json()) as { sha?: unknown };
    return typeof body.sha === 'string' ? body.sha : '';
  } catch {
    return '';
  }
}

const PRIMARY_ORIGIN = 'https://play.stinkdoku.com';

// A GET-only fallback for native apps: the workers.dev address of the same Worker that the custom domain serves.
// Do not point it at the similar `stinkydragons` subdomain: that is a different account's Worker, with no API.
export const FALLBACK_ORIGIN = 'https://stinky-dragons.randy-a03.workers.dev';

/** Public-facing game URL used as the share-sheet link. */
export const PUBLIC_URL = 'https://play.stinkdoku.com';
/** Where the online reveal pictures and their music live (AWS CloudFront in front of a private bucket). */
export const ART_URL = 'https://d2x285nzbbia3z.cloudfront.net/';

export const PRIMARY_API_BASE = `${PRIMARY_ORIGIN}/api/v1`;
export const FALLBACK_API_BASE = `${FALLBACK_ORIGIN}/api/v1`;

const OVERRIDE_KEY = 'stinky-api-base';

type CapacitorWindow = { Capacitor?: { isNativePlatform?: () => boolean } };

export const IS_NATIVE: boolean =
  typeof window !== 'undefined' &&
  Boolean((window as unknown as CapacitorWindow).Capacitor?.isNativePlatform?.());

// The adapter falls back to localStorage until storage.init() runs; on native the override is seen once it is ready.
const readOverride = (): string | null => {
  if (import.meta.env.DEV) return storage.get(OVERRIDE_KEY) || null;
  if (storage.get(OVERRIDE_KEY) !== null) storage.remove(OVERRIDE_KEY);
  return null;
};

function resolveBase(): string {
  if (!IS_NATIVE) return '/api/v1';
  return readOverride() || PRIMARY_API_BASE;
}

function wsFrom(base: string): string {
  if (base.startsWith('http')) return base.replace(/^http/, 'ws');
  const origin = typeof location !== 'undefined' ? location.origin : 'http://localhost';
  return `${origin.replace(/^http/, 'ws')}${base}`;
}

// Live bindings: importers see the new value after refreshApiBase().
export let API_BASE = resolveBase();
export let WS_BASE = wsFrom(API_BASE);

/** Re-resolve after `await storage.init()`: on native the override lives in Preferences. */
export function refreshApiBase(): string {
  API_BASE = resolveBase();
  WS_BASE = wsFrom(API_BASE);
  return API_BASE;
}

/** Link to one of the static pages: with the extension inside the native app (it loads files), without it on the web (the host redirects .html). */
export const pageHref = (name: 'about' | 'privacy' | 'support', native: boolean = IS_NATIVE): string => (native ? `./${name}.html` : `./${name}`);
