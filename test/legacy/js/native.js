// Capacitor bridge wrapper.
//
// The game page is plain ES modules with no bundler, so plugins are reached
// through the global bridge object the native runtime injects at document start:
// `window.Capacitor.Plugins.<Name>`. Capacitor 8 exports every registered plugin
// there on both Android (JSExport.java) and iOS (JSExport.swift) as a plain
// object whose methods proxy to `Capacitor.nativePromise`. This was confirmed on
// the Android emulator and the iOS simulator.
//
// Every function is safe on the web: it degrades to `navigator.vibrate`,
// `navigator.share` / clipboard, `visibilitychange` or a plain no-op, and never
// throws synchronously.

// Mirrors the IS_NATIVE expression in ./config.js, but computed here so this
// module has no imports and can be loaded first / unit-tested in isolation.
function root() {
  if (typeof window !== 'undefined') return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}

const CAPACITOR = root().Capacitor || null;

export const isNative = Boolean(
  CAPACITOR && typeof CAPACITOR.isNativePlatform === 'function' && CAPACITOR.isNativePlatform(),
);

// 'ios' | 'android' | 'web' — used where the platforms need different handling
// (e.g. the Android status bar sits over the decor, not the web view).
export const platform = (() => {
  const cap = root().Capacitor;
  return cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : 'web';
})();

// Live lookup — re-read on every call so a late-injected bridge is picked up.
function plugin(name) {
  const cap = root().Capacitor;
  const plugins = cap && cap.Plugins;
  return plugins ? plugins[name] : undefined;
}

/**
 * Native build number (iOS CFBundleVersion / Android versionCode) via @capacitor/app, or
 * '' on the web or if the plugin is unavailable. Never throws.
 */
export async function nativeBuild() {
  try {
    const app = plugin('App');
    if (!app || typeof app.getInfo !== 'function') return '';
    const info = await app.getInfo();
    return info && info.build ? String(info.build) : '';
  } catch {
    return '';
  }
}

export function hasPlugin(name) {
  return Boolean(plugin(name));
}

function navigatorLike() {
  const nav = root().navigator;
  return nav && typeof nav === 'object' ? nav : null;
}

function documentLike() {
  const doc = root().document;
  return doc && typeof doc === 'object' ? doc : null;
}

// Runs a plugin call, swallowing synchronous throws and rejected promises.
function call(fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') return result.catch(() => undefined);
    return Promise.resolve(result);
  } catch {
    return Promise.resolve(undefined);
  }
}

// ---- Haptics ------------------------------------------------------------
// kinds: selection | light | medium | heavy | success | warning | error
const WEB_VIBRATE = {
  selection: 10,
  light: 15,
  medium: 25,
  heavy: 40,
  success: [15, 40, 15],
  warning: [20, 60, 20],
  error: [40, 80, 40],
};

// selectionChanged() only fires while a selection session is open, so the call is a
// silent no-op unless selectionStart() ran first. That holds on iOS AND
// on Android: @capacitor/haptics' Android code ignores selectionChanged() until
// selectionStart() has set its flag (found on the emulator 2026-11-09 — board taps
// never vibrated). So both platforms open a short session around each tick.
function selection(Haptics) {
  if (typeof Haptics.selectionStart !== 'function') {
    return call(() => Haptics.selectionChanged());
  }
  return call(() => Haptics.selectionStart())
    .then(() => call(() => Haptics.selectionChanged()))
    .then(() => (typeof Haptics.selectionEnd === 'function' ? call(() => Haptics.selectionEnd()) : undefined));
}

export function haptic(kind = 'light') {
  const Haptics = plugin('Haptics');
  if (Haptics) {
    switch (kind) {
      case 'selection':
        return selection(Haptics);
      case 'success':
        return call(() => Haptics.notification({ type: 'SUCCESS' }));
      case 'warning':
        return call(() => Haptics.notification({ type: 'WARNING' }));
      case 'error':
        return call(() => Haptics.notification({ type: 'ERROR' }));
      case 'heavy':
        return call(() => Haptics.impact({ style: 'HEAVY' }));
      case 'medium':
        return call(() => Haptics.impact({ style: 'MEDIUM' }));
      case 'light':
      default:
        return call(() => Haptics.impact({ style: 'LIGHT' }));
    }
  }
  const nav = navigatorLike();
  if (nav && typeof nav.vibrate === 'function') {
    try {
      nav.vibrate(WEB_VIBRATE[kind] || WEB_VIBRATE.light);
    } catch {
      /* ignore */
    }
  }
  return Promise.resolve();
}

// ---- Share --------------------------------------------------------------
export function share({ title = 'StinkDoku', text = '', url = '' } = {}) {
  const Share = plugin('Share');
  if (Share) {
    return call(() => Share.share({ title, text, url: url || undefined, dialogTitle: title })).then(() => true);
  }
  const nav = navigatorLike();
  if (nav && typeof nav.share === 'function') {
    try {
      return nav.share({ title, text, url: url || undefined }).then(() => true, () => copyText(text, url));
    } catch {
      /* fall through to clipboard */
    }
  }
  return copyText(text, url);
}

function copyText(text, url) {
  const nav = navigatorLike();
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

// ---- Status bar ---------------------------------------------------------
// `theme` is the game's own light/dark theme (the resolved `settings.theme`), not the glyph
// colour — the two are inverted for readability, so this maps to Capacitor's
// Style enum (see @capacitor/status-bar: DARK = "light text for dark
// backgrounds", LIGHT = "dark text for light backgrounds"):
//   'dark'    → DARK    → light glyphs, for the dark app background (dark mode)
//   'light'   → LIGHT   → dark glyphs, for the light app background (light mode)
//   'default' → DEFAULT → follow the device appearance
export function statusBar(theme = 'light') {
  const StatusBar = plugin('StatusBar');
  if (!StatusBar) return Promise.resolve();
  const style = theme === 'dark' ? 'DARK' : theme === 'default' ? 'DEFAULT' : 'LIGHT';
  return call(() => StatusBar.setStyle({ style }));
}

// ---- Splash screen ------------------------------------------------------
export function hideSplash() {
  const SplashScreen = plugin('SplashScreen');
  if (!SplashScreen) return Promise.resolve();
  return call(() => SplashScreen.hide());
}


// ---- Lifecycle ----------------------------------------------------------
function nativeListener(name, eventName, fn) {
  const P = plugin(name);
  if (!P || typeof P.addListener !== 'function') return null;
  let handle;
  try {
    handle = P.addListener(eventName, fn);
  } catch {
    return null;
  }
  return () => {
    Promise.resolve(handle)
      .then((h) => (h && typeof h.remove === 'function' ? h.remove() : undefined))
      .catch(() => {});
  };
}

function onVisibility(fn, hidden) {
  const doc = documentLike();
  if (!doc || typeof doc.addEventListener !== 'function') return () => {};
  const handler = () => {
    if (Boolean(doc.hidden) === hidden) fn();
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

export function onAppPause(fn) {
  return nativeListener('App', 'pause', fn) || onVisibility(fn, true);
}

export function onAppResume(fn) {
  return nativeListener('App', 'resume', fn) || onVisibility(fn, false);
}

export function onBackButton(fn) {
  return nativeListener('App', 'backButton', fn) || (() => {});
}

// Android only: send the app to the background. This is the back button's last
// resort once no modal is open and the player is not in a head-to-head.
// On web (and iOS, which has no back button) the plugin is absent, so it no-ops.
export function minimizeApp() {
  const App = plugin('App');
  if (!App || typeof App.minimizeApp !== 'function') return Promise.resolve();
  return call(() => App.minimizeApp());
}

// ---- Preferences (survives WebView storage eviction on native) ----------
export const prefs = {
  get(key) {
    const Preferences = plugin('Preferences');
    if (Preferences) {
      return call(() => Preferences.get({ key })).then((r) => (r && typeof r.value === 'string' ? r.value : null));
    }
    try {
      const store = root().localStorage;
      return Promise.resolve(store ? store.getItem(key) : null);
    } catch {
      return Promise.resolve(null);
    }
  },
  set(key, value) {
    const Preferences = plugin('Preferences');
    if (Preferences) return call(() => Preferences.set({ key, value: String(value) })).then(() => true);
    try {
      const store = root().localStorage;
      if (store) store.setItem(key, String(value));
    } catch {
      /* ignore */
    }
    return Promise.resolve(true);
  },
  remove(key) {
    const Preferences = plugin('Preferences');
    if (Preferences) return call(() => Preferences.remove({ key })).then(() => true);
    try {
      const store = root().localStorage;
      if (store) store.removeItem(key);
    } catch {
      /* ignore */
    }
    return Promise.resolve(true);
  },
};

// ---- Local notifications (optional daily reminder) --------------------
const DAILY_NOTIFICATION_ID = 1;
// How many days ahead the reminder is scheduled (ids 1..N). See notify.scheduleDaily.
export const DAILY_REMINDER_DAYS = 7;
function dailyReminderIds() {
  return Array.from({ length: DAILY_REMINDER_DAYS }, (_, day) => DAILY_NOTIFICATION_ID + day);
}

// The UTC day ('YYYY-MM-DD') for an instant. This is the SAME day the daily
// puzzle uses (`todayUTC()` in ./puzzle.js), so "today's daily is done" is
// measured against the puzzle's UTC day — not the device's local day, and not
// the (possibly next) UTC day the reminder instant lands on.
export function utcDay(date = new Date()) {
  return new Date(date).toISOString().slice(0, 10);
}

// The next Date at `hour:minute` in LOCAL time: today if that is still ahead,
// otherwise tomorrow. `skipToday` forces the next local day (used once today's
// daily is finished, so the player is not nudged about a puzzle they already did).
export function nextDailyAt(hour, minute, now = new Date(), skipToday = false) {
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (skipToday || at.getTime() <= new Date(now).getTime()) at.setDate(at.getDate() + 1);
  return at;
}

// The first fire time for the daily reminder. `doneUtc` is the UTC day
// ('YYYY-MM-DD') the player already finished today, or null. `todayUtc` is the
// current UTC day — the caller passes the puzzle's `todayUTC()` so the two agree.
// When they match, today's reminder is skipped and it starts tomorrow.
export function dailyReminderAt(hour, minute, doneUtc = null, now = new Date(), todayUtc = utcDay(now)) {
  const skipToday = Boolean(doneUtc) && doneUtc === todayUtc;
  return nextDailyAt(hour, minute, now, skipToday);
}

export const notify = {
  // Resolves to 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unavailable'.
  async requestPermission() {
    const LN = plugin('LocalNotifications');
    if (!LN) return 'unavailable';
    try {
      const current = await LN.checkPermissions();
      if (current && current.display === 'granted') return 'granted';
      const next = await LN.requestPermissions();
      return (next && next.display) || 'denied';
    } catch {
      return 'denied';
    }
  },
  // One friendly nudge a day at the chosen local time. `at` is the first fire time (see
  // `dailyReminderAt`); it defaults to the next occurrence of `hour:minute`.
  //
  // The plugin cannot repeat a notification that has an `at` date (it ignores `every`, on iOS
  // and Android), so the old single entry fired once and then never again until the app was
  // opened. Instead the next DAILY_REMINDER_DAYS days are each scheduled as their own one-time
  // notification, and every launch or finished daily replaces the set. A player away for longer
  // than that stops being reminded, which is the polite outcome anyway.
  // Returns true when scheduled.
  async scheduleDaily(hour = 17, minute = 0, at) {
    const LN = plugin('LocalNotifications');
    if (!LN) return false;
    try {
      const first = at instanceof Date ? at : nextDailyAt(hour, minute);
      await LN.cancel({ notifications: dailyReminderIds().map((id) => ({ id })) });
      await LN.schedule({
        notifications: dailyReminderIds().map((id, day) => {
          const when = new Date(first);
          when.setDate(when.getDate() + day); // local days, so the hour holds across a clock change
          return {
            id,
            title: 'StinkDoku 🐉',
            body: "Today's Daily Race is ready!",
            smallIcon: 'ic_stat_dragon',
            // A reminder does not need a to-the-second alarm, and an exact alarm
            // would bounce the player to the system "Alarms & reminders" screen
            // on Android 12+. Inexact is friendlier and needs no extra permission.
            isExactNotification: false,
            schedule: { at: when, allowWhileIdle: true },
          };
        }),
      });
      return true;
    } catch {
      return false;
    }
  },
  async cancelDaily() {
    const LN = plugin('LocalNotifications');
    if (!LN) return false;
    try {
      await LN.cancel({ notifications: dailyReminderIds().map((id) => ({ id })) });
      return true;
    } catch {
      return false;
    }
  },
  // Fired when the player taps the reminder (native only). Returns an unsubscribe fn.
  onAction(fn) {
    return nativeListener('LocalNotifications', 'localNotificationActionPerformed', fn) || (() => {});
  },
};

// ---- Optional platform sign-in (Game Center / Play Games) -----------
//
// A small first-party Capacitor plugin (`GameServices`) with a deliberately tiny
// surface. Every call RESOLVES and never throws, reporting `available:false` with a
// reason when the platform has no store-side setup yet — so the game never blocks on
// sign-in and the web build stays completely inert.
//
// Platform ids are handled by the caller (`public/js/friends.js` hashes them), so this
// wrapper only passes them through.
function platformKind() {
  const cap = root().Capacitor;
  const platform = cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : null;
  if (platform === 'ios' || platform === 'android') return platform;
  return isNative ? 'unknown' : null;
}

export const gameServices = {
  // → { available, platform, reason }
  async isAvailable() {
    const GameServices = plugin('GameServices');
    if (!GameServices) return { available: false, platform: platformKind(), reason: 'web' };
    const result = await call(() => GameServices.isAvailable());
    if (result && typeof result.available === 'boolean') return result;
    return { available: false, platform: platformKind(), reason: 'unavailable' };
  },

  // → { signedIn, displayName, playerId, reason }
  async signIn() {
    const GameServices = plugin('GameServices');
    if (!GameServices) return { signedIn: false, reason: 'web' };
    const result = await call(() => GameServices.signIn());
    return result && typeof result === 'object' ? result : { signedIn: false, reason: 'unavailable' };
  },

  // → { signedOut, reason }  (Game Center cannot be signed out programmatically)
  async signOut() {
    const GameServices = plugin('GameServices');
    if (!GameServices) return { signedOut: false, reason: 'web' };
    const result = await call(() => GameServices.signOut());
    return result && typeof result === 'object' ? result : { signedOut: false, reason: 'unavailable' };
  },

  // → { ok, playerId, publicKeyUrl, signature, salt, timestamp } — Apple's signed proof of the
  // Game Center sign-in, for the server's identity check (iOS only; never throws).
  async getIdentity() {
    const GameServices = plugin('GameServices');
    if (!GameServices) return { ok: false, reason: 'web' };
    const result = await call(() => GameServices.getIdentity());
    return result && typeof result === 'object' ? result : { ok: false, reason: 'unavailable' };
  },

  // → { friends: [{ playerId, displayName }] }
  async getFriends() {
    const GameServices = plugin('GameServices');
    if (!GameServices) return { friends: [] };
    const result = await call(() => GameServices.getFriends());
    if (result && Array.isArray(result.friends)) return result;
    return { friends: [] };
  },
};

