import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';

// The wrapper reads `globalThis.Capacitor` live on every call, so the native
// bridge can be stubbed per test without re-importing the module. `isNative` is
// computed once at import (web here), which the first test checks.
const native = await import('./native');

function stubBridge(plugins: Record<string, unknown>) {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: plugins });
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('native: web fallbacks', () => {
  it('reports not-native and every call is a safe no-op', async () => {
    vi.stubGlobal('navigator', {});
    expect(native.isNative).toBe(false);
    expect(native.hasPlugin('Haptics')).toBe(false);
    await expect(native.share({ text: 'hi' })).resolves.toBe(false);
    await expect(native.statusBar()).resolves.toBeUndefined();
    await expect(native.hideSplash()).resolves.toBeUndefined();
    expect(typeof native.onAppPause(() => {})).toBe('function');
    expect(typeof native.onAppResume(() => {})).toBe('function');
    expect(typeof native.onBackButton(() => {})).toBe('function');
    await expect(native.minimizeApp()).resolves.toBeUndefined();
    await expect(native.prefs.get('missing')).resolves.toBeNull();
    await expect(native.prefs.set('k', 'v')).resolves.toBe(true);
    await expect(native.prefs.remove('k')).resolves.toBe(true);
    await expect(native.notify.requestPermission()).resolves.toBe('unavailable');
    await expect(native.notify.scheduleDaily(17, 0)).resolves.toBe(false);
    await expect(native.notify.cancelDaily()).resolves.toBe(false);
    expect(typeof native.notify.onAction(() => {})).toBe('function');
  });
});

describe('native: plugin calls (stubbed bridge)', () => {
  it('share() calls the Share plugin', async () => {
    const share = vi.fn(() => Promise.resolve({}));
    stubBridge({ Share: { share } });
    await expect(native.share({ title: 'T', text: 'body', url: 'https://x' })).resolves.toBe(true);
    expect(share).toHaveBeenCalledWith({ title: 'T', text: 'body', url: 'https://x', dialogTitle: 'T' });
  });
});

describe('native: plugin calls, storage', () => {
  it('prefs round-trips through Preferences', async () => {
    const store = new Map();
    stubBridge({
      Preferences: {
        get: ({ key }: { key: string }) => Promise.resolve({ value: store.has(key) ? store.get(key) : null }),
        set: ({ key, value }: { key: string; value: string }) => {
          store.set(key, value);
          return Promise.resolve();
        },
        remove: ({ key }: { key: string }) => {
          store.delete(key);
          return Promise.resolve();
        },
      },
    });
    await expect(native.prefs.set('a', '1')).resolves.toBe(true);
    await expect(native.prefs.get('a')).resolves.toBe('1');
    await expect(native.prefs.get('b')).resolves.toBeNull();
    await expect(native.prefs.remove('a')).resolves.toBe(true);
    await expect(native.prefs.get('a')).resolves.toBeNull();
  });
});

describe('native: plugin calls, reminders', () => {
  it('notify.* calls LocalNotifications', async () => {
    const schedule = vi.fn(() => Promise.resolve({ notifications: [{ id: 1 }] }));
    const cancel = vi.fn(() => Promise.resolve());
    const requestPermissions = vi.fn(() => Promise.resolve({ display: 'granted' }));
    const checkPermissions = vi.fn(() => Promise.resolve({ display: 'prompt' }));
    stubBridge({ LocalNotifications: { schedule, cancel, requestPermissions, checkPermissions } });
    await expect(native.notify.requestPermission()).resolves.toBe('granted');
    const at = native.nextDailyAt(9, 30);
    await expect(native.notify.scheduleDaily(9, 30, at)).resolves.toBe(true);
    // One notification per day for the next week, each at the same local time. The plugin ignores
    // `every` when `at` is set, so a single repeating entry would fire only once.
    const sent = (schedule.mock.calls[0] as unknown as [{ notifications: { id: number; schedule: { at: Date; every?: unknown } }[] }])[0].notifications;
    expect(sent).toHaveLength(native.DAILY_REMINDER_DAYS);
    expect(sent.map((n) => n.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(sent[0]).toMatchObject({
      title: 'StinkDoku 🐉',
      body: "Today's Daily Race is ready!",
      smallIcon: 'ic_stat_dragon',
      isExactNotification: false,
      schedule: { at, allowWhileIdle: true },
    });
    for (const [day, n] of sent.entries()) {
      expect(n.schedule.every).toBeUndefined();
      const expected = new Date(at);
      expected.setDate(expected.getDate() + day);
      expect(n.schedule.at.getTime()).toBe(expected.getTime());
      expect(n.schedule.at.getHours()).toBe(9);
      expect(n.schedule.at.getMinutes()).toBe(30);
    }
    // The old set is cleared before the new one is scheduled, and cancelDaily clears all of it.
    const all = { notifications: [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id })) };
    expect(cancel).toHaveBeenCalledWith(all);
    cancel.mockClear();
    await expect(native.notify.cancelDaily()).resolves.toBe(true);
    expect(cancel).toHaveBeenCalledWith(all);
  });
});

describe('native: plugin calls, lifecycle', () => {
  it('lifecycle listeners attach and detach', async () => {
    const remove = vi.fn(() => Promise.resolve());
    const addListener = vi.fn(() => Promise.resolve({ remove }));
    stubBridge({ App: { addListener } });
    const off = native.onAppPause(() => {});
    expect(addListener).toHaveBeenCalledWith('pause', expect.any(Function));
    off();
    await tick();
    expect(remove).toHaveBeenCalled();
  });

  it('onPageVisibility reports the page hidden and shown in the phone apps too, and reads the state when handled', () => {
    const handlers: Array<() => void> = [];
    const doc = { hidden: false, addEventListener: (_: string, fn: () => void) => handlers.push(fn), removeEventListener: vi.fn() };
    vi.stubGlobal('document', doc);
    stubBridge({ App: { addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })) } });
    const seen: boolean[] = [];
    const off = native.onPageVisibility((visible) => seen.push(visible));
    const fire = (): void => handlers.forEach((fn) => fn());
    doc.hidden = true;
    fire();
    doc.hidden = false;
    fire();
    expect(seen).toEqual([false, true]);
    off();
    expect(doc.removeEventListener).toHaveBeenCalledTimes(2);
  });

  it('statusBar sets the status bar style through Capacitor SystemBars (the status bar only, never the navigation bar), and hideSplash maps to its plugin', async () => {
    const setStyle = vi.fn(() => Promise.resolve());
    const hide = vi.fn(() => Promise.resolve());
    stubBridge({ SystemBars: { setStyle }, SplashScreen: { hide } });
    await native.statusBar('dark');
    await native.statusBar('light');
    await native.statusBar('default');
    expect(setStyle.mock.calls).toEqual([[{ style: 'DARK', bar: 'StatusBar' }], [{ style: 'LIGHT', bar: 'StatusBar' }], [{ style: 'DEFAULT', bar: 'StatusBar' }]]);
    await native.hideSplash();
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it('statusBar no longer uses the StatusBar plugin (its deprecated color calls), and is a no-op without SystemBars', async () => {
    const old = vi.fn(() => Promise.resolve());
    stubBridge({ StatusBar: { setStyle: old } });
    await expect(native.statusBar('dark')).resolves.toBeUndefined();
    expect(old).not.toHaveBeenCalled();
  });

  it('package.json no longer depends on the StatusBar plugin', () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain('@capacitor/status-bar');
  });

  it('minimizeApp() calls the App plugin (Android back button)', async () => {
    const minimizeApp = vi.fn(() => Promise.resolve());
    stubBridge({ App: { minimizeApp } });
    await expect(native.minimizeApp()).resolves.toBeUndefined();
    expect(minimizeApp).toHaveBeenCalledTimes(1);
  });

  it('minimizeApp() no-ops when the App plugin has no minimizeApp method', async () => {
    stubBridge({ App: { addListener: () => Promise.resolve({ remove: () => {} }) } });
    await expect(native.minimizeApp()).resolves.toBeUndefined();
  });
});

describe('native: daily reminder scheduling', () => {
  it('utcDay() matches the daily puzzle’s UTC day', () => {
    expect(native.utcDay(new Date('2026-11-02T23:59:59Z'))).toBe('2026-11-02');
    expect(native.utcDay(new Date('2026-11-03T00:00:00Z'))).toBe('2026-11-03');
  });

  it('nextDailyAt() picks today when the time is still ahead, otherwise tomorrow', () => {
    const now = new Date();
    now.setHours(9, 0, 0, 0);

    const later = native.nextDailyAt(17, 30, now);
    expect([later.getHours(), later.getMinutes()]).toEqual([17, 30]);
    expect(later.getDate()).toBe(now.getDate()); // same local day
    expect(later.getTime()).toBeGreaterThan(now.getTime());

    const earlier = native.nextDailyAt(8, 0, now);
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    expect([earlier.getHours(), earlier.getMinutes()]).toEqual([8, 0]);
    expect(earlier.getDate()).toBe(tomorrow.getDate()); // next local day
    expect(earlier.getTime()).toBeGreaterThan(now.getTime());
  });
});

describe('native: daily reminder times', () => {
  it('nextDailyAt() skips today when asked', () => {
    const now = new Date();
    now.setHours(9, 0, 0, 0);
    const at = native.nextDailyAt(17, 30, now, true);
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    expect([at.getHours(), at.getMinutes()]).toEqual([17, 30]);
    expect(at.getDate()).toBe(tomorrow.getDate());
  });

  it('dailyReminderAt() skips today only when the CURRENT UTC day is already done', () => {
    const now = new Date();
    now.setHours(9, 0, 0, 0);
    const todayUtc = native.utcDay(now);
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);

    // Finished today's daily (same UTC day) → today's reminder is skipped.
    const skipped = native.dailyReminderAt(17, 30, todayUtc, now, todayUtc);
    expect(skipped.getDate()).toBe(tomorrow.getDate());

    // Finished some other day → today's reminder is kept.
    const kept = native.dailyReminderAt(17, 30, '2000-01-01', now, todayUtc);
    expect(kept.getDate()).toBe(now.getDate());
  });

  it('handles a reminder time after the UTC rollover', () => {
    // 18:00Z on 2026-11-02. A late local reminder (23:30) can land on the NEXT
    // UTC day, but "today" for the reminder is the UTC day of `now` (the same
    // UTC day the daily puzzle uses), never the reminder instant's UTC day.
    const now = new Date(Date.UTC(2026, 10, 2, 18, 0, 0));
    const todayUtc = native.utcDay(now);
    expect(todayUtc).toBe('2026-11-02');
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);

    // Finished the 2026-11-02 daily → skip today, first fire tomorrow at 23:30 local.
    const skipped = native.dailyReminderAt(23, 30, '2026-11-02', now, todayUtc);
    expect([skipped.getHours(), skipped.getMinutes()]).toEqual([23, 30]);
    expect(skipped.getDate()).toBe(tomorrow.getDate());
    expect(skipped.getTime()).toBeGreaterThan(now.getTime());

    // Not finished → the next 23:30 local occurrence (today if still ahead, else tomorrow).
    const kept = native.dailyReminderAt(23, 30, null, now, todayUtc);
    expect([kept.getHours(), kept.getMinutes()]).toEqual([23, 30]);
    expect(kept.getTime()).toBeGreaterThan(now.getTime());
  });
});
