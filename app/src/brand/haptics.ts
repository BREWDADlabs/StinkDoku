// Haptics. In the phone apps it uses the Capacitor Haptics plugin, reached through window.Capacitor.Plugins
// (looked up live on each call); on the web it uses navigator.vibrate; with neither it does nothing. It never throws.
// Kinds: selection | light | medium | heavy | success | warning | error.

export type HapticKind = 'selection' | 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error';

interface HapticsPlugin {
  impact(o: { style: string }): unknown;
  notification(o: { type: string }): unknown;
  selectionChanged(): unknown;
  selectionStart?(): unknown;
  selectionEnd?(): unknown;
}

const WEB_VIBRATE: Record<HapticKind, number | number[]> = {
  selection: 10,
  light: 15,
  medium: 25,
  heavy: 40,
  success: [15, 40, 15],
  warning: [20, 60, 20],
  error: [40, 80, 40],
};

let enabled = true;

/** The Haptics setting: when off, haptic() does nothing. */
export function setHapticsEnabled(on: boolean): void {
  enabled = on;
}

function plugin(): HapticsPlugin | undefined {
  const cap = (globalThis as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  return cap?.Plugins?.Haptics as HapticsPlugin | undefined;
}

// Runs a plugin call, swallowing synchronous throws and rejected promises.
function call(fn: () => unknown): Promise<unknown> {
  try {
    const result = fn();
    if (result && typeof (result as Promise<unknown>).then === 'function') return (result as Promise<unknown>).catch(() => undefined);
    return Promise.resolve(result);
  } catch {
    return Promise.resolve(undefined);
  }
}

// selectionChanged() only buzzes while a selection session is open (iOS and Android). One session is opened at the first
// tick and kept open, so each later tick is a single call to the phone. The ticks of a fast swipe are queued one after
// another, so they can never close each other's session. The session is closed when the app goes to the background
// (the phone may drop it there) and opened again at the next tick.
let sessionOpen = false;
let queue: Promise<unknown> = Promise.resolve();
let watching = false;

function closeSession(): void {
  const h = plugin();
  if (!sessionOpen || !h) return;
  sessionOpen = false;
  queue = queue.then(() => (typeof h.selectionEnd === 'function' ? call(() => h.selectionEnd?.()) : undefined));
}

function watchBackground(): void {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closeSession();
  });
}

function selection(h: HapticsPlugin): Promise<unknown> {
  if (typeof h.selectionStart !== 'function') return call(() => h.selectionChanged());
  watchBackground();
  queue = queue.then(async () => {
    if (!sessionOpen) {
      await call(() => h.selectionStart?.());
      sessionOpen = true;
    }
    await call(() => h.selectionChanged());
  });
  return queue;
}

/** For tests: forget the open selection session. */
export function resetHapticSession(): void {
  sessionOpen = false;
  queue = Promise.resolve();
}

function native(h: HapticsPlugin, kind: string): Promise<unknown> {
  switch (kind) {
    case 'selection': return selection(h);
    case 'success': return call(() => h.notification({ type: 'SUCCESS' }));
    case 'warning': return call(() => h.notification({ type: 'WARNING' }));
    case 'error': return call(() => h.notification({ type: 'ERROR' }));
    case 'heavy': return call(() => h.impact({ style: 'HEAVY' }));
    case 'medium': return call(() => h.impact({ style: 'MEDIUM' }));
    default: return call(() => h.impact({ style: 'LIGHT' }));
  }
}

/** Plays a haptic. Resolves when done; resolves quietly when haptics are off or unavailable. */
export function haptic(kind: HapticKind | string = 'light'): Promise<void> {
  if (!enabled) return Promise.resolve();
  const h = plugin();
  if (h) return native(h, kind).then(() => undefined);
  const nav = globalThis.navigator as { vibrate?: (p: number | number[]) => boolean } | undefined;
  if (nav && typeof nav.vibrate === 'function') {
    try {
      nav.vibrate(WEB_VIBRATE[kind as HapticKind] ?? WEB_VIBRATE.light);
    } catch {
      /* a browser that refuses to vibrate (no user gesture yet): stay quiet */
    }
  }
  return Promise.resolve();
}
