// Capacitor bridge helpers. The game page reaches
// plugins through the global bridge the native runtime injects at document start:
// window.Capacitor.Plugins.<Name>. Every helper is safe on the web and never throws.

interface CapacitorLike {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
}

interface Root {
  Capacitor?: CapacitorLike;
  navigator?: unknown;
  document?: unknown;
  localStorage?: unknown;
}

export const root = (): Root => (typeof window !== 'undefined' ? (window as unknown as Root) : (globalThis as unknown as Root));

const CAPACITOR = root().Capacitor ?? null;

/** True when running inside the native shell. Computed once at import: the runtime injects the bridge before any script runs. */
export const isNative = Boolean(CAPACITOR && typeof CAPACITOR.isNativePlatform === 'function' && CAPACITOR.isNativePlatform());

/** 'ios' | 'android' | 'web' */
export const platform: string = (() => {
  const cap = root().Capacitor;
  return cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : 'web';
})();

/** Live lookup: re-read on every call so a late-injected bridge is picked up. */
export function plugin<T = Record<string, (...args: unknown[]) => unknown>>(name: string): T | undefined {
  const plugins = root().Capacitor?.Plugins;
  return plugins ? (plugins[name] as T | undefined) : undefined;
}

export function hasPlugin(name: string): boolean {
  return Boolean(plugin(name));
}

export function navigatorLike(): Record<string, unknown> | null {
  const nav = root().navigator;
  return nav && typeof nav === 'object' ? (nav as Record<string, unknown>) : null;
}

export function documentLike(): (EventTarget & { hidden?: boolean }) | null {
  const doc = root().document;
  return doc && typeof doc === 'object' ? (doc as EventTarget & { hidden?: boolean }) : null;
}

/** Runs a plugin call, swallowing synchronous throws and rejected promises. */
export function call<T = unknown>(fn: () => unknown): Promise<T | undefined> {
  try {
    const result = fn();
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      return (result as Promise<T>).catch(() => undefined);
    }
    return Promise.resolve(result as T);
  } catch {
    return Promise.resolve(undefined);
  }
}

type Listener = (...args: unknown[]) => unknown;

/** Adds a native event listener, or returns null when the plugin is absent. Returns an unsubscribe function. */
export function nativeListener(name: string, eventName: string, fn: Listener): (() => void) | null {
  const P = plugin<{ addListener?: (event: string, fn: Listener) => unknown }>(name);
  if (!P || typeof P.addListener !== 'function') return null;
  let handle: unknown;
  try {
    handle = P.addListener(eventName, fn);
  } catch {
    return null;
  }
  return () => {
    Promise.resolve(handle)
      .then((h) => (h && typeof (h as { remove?: () => unknown }).remove === 'function' ? (h as { remove: () => unknown }).remove() : undefined))
      .catch(() => undefined);
  };
}

/** 'ios' | 'android' for the phone apps, 'unknown' for another native shell, null on the web. */
export function platformKind(): string | null {
  const cap = root().Capacitor;
  const p = cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : null;
  if (p === 'ios' || p === 'android') return p;
  return isNative ? 'unknown' : null;
}
