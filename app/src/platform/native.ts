// Capacitor bridge wrapper: share, status bar, splash, lifecycle and Preferences (haptics live in brand/haptics.ts).
// Every function degrades on the web to navigator.share / clipboard, visibilitychange or a plain no-op,
// and never throws synchronously.
import { call, documentLike, nativeListener, navigatorLike, plugin, root } from './nativeBridge';

export { hasPlugin, isNative, platform } from './nativeBridge';
export { gameServices } from './nativeGame';
export { DAILY_REMINDER_DAYS, dailyReminderAt, nextDailyAt, notify, utcDay } from './nativeNotify';

/** Native build number (iOS CFBundleVersion / Android versionCode), or '' on the web. Never throws. */
export async function nativeBuild(): Promise<string> {
  try {
    const app = plugin<{ getInfo?: () => Promise<{ build?: unknown }> }>('App');
    if (!app || typeof app.getInfo !== 'function') return '';
    const info = await app.getInfo();
    return info && info.build ? String(info.build) : '';
  } catch {
    return '';
  }
}

// ---- Share ----------------------------------------------------------------
export function share({ title = 'StinkDoku', text = '', url = '' } = {}): Promise<boolean> {
  const Share = plugin<{ share(o: unknown): unknown }>('Share');
  if (Share) return call(() => Share.share({ title, text, url: url || undefined, dialogTitle: title })).then(() => true);
  const nav = navigatorLike() as { share?: (o: unknown) => Promise<unknown> } | null;
  if (nav && typeof nav.share === 'function') {
    try {
      return nav.share({ title, text, url: url || undefined }).then(() => true, () => copyText(text, url));
    } catch {
      /* fall through to the clipboard */
    }
  }
  return copyText(text, url);
}

function copyText(text: string, url: string): Promise<boolean> {
  const nav = navigatorLike() as { clipboard?: { writeText?: (v: string) => Promise<unknown> } } | null;
  const value = [text, url].filter(Boolean).join('\n');
  if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      return nav.clipboard.writeText(value).then(() => true, () => false);
    } catch {
      /* fall through */
    }
  }
  return Promise.resolve(false);
}

// ---- Status bar (SystemBars) and splash -------------------------------------
/**
 * `theme` is the game's own theme; the glyph color is the opposite (DARK = light text on a dark background). It goes through
 * Capacitor's built-in SystemBars (the status bar only, never the navigation bar): the old StatusBar plugin read and set the
 * deprecated window status bar color, which Google Play flags and Android 15 and later ignore.
 */
export function statusBar(theme: 'light' | 'dark' | 'default' = 'light'): Promise<void> {
  const SystemBars = plugin<{ setStyle(o: unknown): unknown }>('SystemBars');
  if (!SystemBars) return Promise.resolve();
  const style = theme === 'dark' ? 'DARK' : theme === 'default' ? 'DEFAULT' : 'LIGHT';
  return call(() => SystemBars.setStyle({ style, bar: 'StatusBar' })).then(() => undefined);
}

export function hideSplash(): Promise<void> {
  const SplashScreen = plugin<{ hide(): unknown }>('SplashScreen');
  if (!SplashScreen) return Promise.resolve();
  return call(() => SplashScreen.hide()).then(() => undefined);
}

// ---- Lifecycle --------------------------------------------------------------
function onVisibility(fn: () => void, hidden: boolean): () => void {
  const doc = documentLike();
  if (!doc || typeof doc.addEventListener !== 'function') return () => undefined;
  const handler = (): void => {
    if (Boolean((doc as { hidden?: boolean }).hidden) === hidden) fn();
  };
  doc.addEventListener('visibilitychange', handler);
  return () => {
    try {
      doc.removeEventListener('visibilitychange', handler);
    } catch {
      /* ignore */
    }
  };
}

export const onAppPause = (fn: () => void): (() => void) => nativeListener('App', 'pause', fn) ?? onVisibility(fn, true);
export const onAppResume = (fn: () => void): (() => void) => nativeListener('App', 'resume', fn) ?? onVisibility(fn, false);

/**
 * The page's own hidden / shown signal, in the phone apps too. There it comes on top of the App plugin's pause and
 * resume: either one can be late or missing when the system takes the app away, so whoever saves on leaving listens to
 * both. The state is read when the event is handled, so a late event never reports a page that is back as hidden.
 */
export function onPageVisibility(fn: (visible: boolean) => void): () => void {
  const offHidden = onVisibility(() => fn(false), true);
  const offShown = onVisibility(() => fn(true), false);
  return () => {
    offHidden();
    offShown();
  };
}
export const onBackButton = (fn: (...args: unknown[]) => unknown): (() => void) =>
  nativeListener('App', 'backButton', fn) ?? (() => undefined);

/** Android only: send the app to the background (the back button's last resort). No-ops elsewhere. */
export function minimizeApp(): Promise<void> {
  const App = plugin<{ minimizeApp?: () => unknown }>('App');
  if (!App || typeof App.minimizeApp !== 'function') return Promise.resolve();
  return call(() => App.minimizeApp?.()).then(() => undefined);
}

// ---- Preferences (survives WebView storage eviction on native) --------------
interface PreferencesPlugin {
  get(o: { key: string }): unknown;
  set(o: { key: string; value: string }): unknown;
  remove(o: { key: string }): unknown;
}
type StorageLike = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
const webStore = (): StorageLike | null => {
  try {
    return (root().localStorage as StorageLike | undefined) ?? null;
  } catch {
    return null;
  }
};

export const prefs = {
  /** Like get, but a read that fails rejects instead of looking like an empty key. Without the plugin it is the same as get. */
  async getChecked(key: string): Promise<string | null> {
    const P = plugin<PreferencesPlugin>('Preferences');
    if (!P) return prefs.get(key);
    const r = (await P.get({ key })) as { value?: unknown } | undefined;
    if (!r || typeof r !== 'object') throw new Error('Preferences read failed');
    return typeof r.value === 'string' ? r.value : null;
  },
  get(key: string): Promise<string | null> {
    const P = plugin<PreferencesPlugin>('Preferences');
    if (P) return call<{ value?: unknown }>(() => P.get({ key })).then((r) => (r && typeof r.value === 'string' ? r.value : null));
    try {
      return Promise.resolve(webStore()?.getItem(key) ?? null);
    } catch {
      return Promise.resolve(null);
    }
  },
  set(key: string, value: unknown): Promise<boolean> {
    const P = plugin<PreferencesPlugin>('Preferences');
    if (P) return call(() => P.set({ key, value: String(value) })).then(() => true);
    try {
      webStore()?.setItem(key, String(value));
    } catch {
      /* ignore */
    }
    return Promise.resolve(true);
  },
  remove(key: string): Promise<boolean> {
    const P = plugin<PreferencesPlugin>('Preferences');
    if (P) return call(() => P.remove({ key })).then(() => true);
    try {
      webStore()?.removeItem(key);
    } catch {
      /* ignore */
    }
    return Promise.resolve(true);
  },
};
