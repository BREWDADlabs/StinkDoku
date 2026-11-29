import { afterEach, describe, expect, it, vi } from 'vitest';
import { haptic, resetHapticSession, setHapticsEnabled } from './haptics';

const bridge = (platform: string, Haptics: Record<string, unknown>): void => {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform, Plugins: { Haptics } });
};

afterEach(() => {
  vi.unstubAllGlobals();
  setHapticsEnabled(true);
  resetHapticSession();
});

describe('haptics on the phone apps (stubbed bridge)', () => {
  it('routes kinds to the Haptics plugin', async () => {
    const impact = vi.fn(() => Promise.resolve());
    const notification = vi.fn(() => Promise.resolve());
    const selectionChanged = vi.fn(() => Promise.resolve());
    bridge('ios', { impact, notification, selectionChanged });
    for (const kind of ['selection', 'light', 'heavy', 'success', 'error']) await haptic(kind);
    expect(selectionChanged).toHaveBeenCalledTimes(1);
    expect(impact.mock.calls).toEqual([[{ style: 'LIGHT' }], [{ style: 'HEAVY' }]]);
    expect(notification.mock.calls).toEqual([[{ type: 'SUCCESS' }], [{ type: 'ERROR' }]]);
  });

  it('medium and warning map to MEDIUM and WARNING', async () => {
    const impact = vi.fn(() => Promise.resolve());
    const notification = vi.fn(() => Promise.resolve());
    bridge('ios', { impact, notification, selectionChanged: vi.fn() });
    await haptic('medium');
    await haptic('warning');
    expect(impact).toHaveBeenCalledWith({ style: 'MEDIUM' });
    expect(notification).toHaveBeenCalledWith({ type: 'WARNING' });
  });

  it('selection opens one session on iOS and on Android and keeps it: later ticks are one call each', async () => {
    for (const platform of ['ios', 'android']) {
      resetHapticSession();
      const order: string[] = [];
      const step = (name: string) => vi.fn(() => { order.push(name); return Promise.resolve(); });
      bridge(platform, { selectionStart: step('start'), selectionChanged: step('changed'), selectionEnd: step('end'), impact: vi.fn() });
      await haptic('selection');
      await haptic('selection');
      expect(order, platform).toEqual(['start', 'changed', 'changed']);
    }
  });

  it('selection survives a failing selectionStart and never throws', async () => {
    const selectionChanged = vi.fn(() => Promise.resolve());
    bridge('ios', { selectionStart: () => Promise.reject(new Error('x')), selectionChanged });
    await expect(haptic('selection')).resolves.toBeUndefined();
    expect(selectionChanged).toHaveBeenCalledTimes(1);
  });

  it('a throwing plugin never throws to the caller', async () => {
    bridge('android', { impact: () => { throw new Error('boom'); }, selectionChanged: vi.fn() });
    await expect(haptic('light')).resolves.toBeUndefined();
  });
});

describe('the selection session (swipes)', () => {
  it('overlapping ticks (a fast swipe) are queued: every one buzzes, none closes another', async () => {
    const order: string[] = [];
    const slow = (name: string) => vi.fn(() => new Promise<void>((r) => setTimeout(() => (order.push(name), r()), 5)));
    bridge('android', { selectionStart: slow('start'), selectionChanged: slow('changed'), selectionEnd: slow('end'), impact: vi.fn() });
    await Promise.all([haptic('selection'), haptic('selection'), haptic('selection')]);
    expect(order).toEqual(['start', 'changed', 'changed', 'changed']);
  });

  it('the session closes when the app goes to the background and opens again at the next tick', async () => {
    const order: string[] = [];
    const step = (name: string) => vi.fn(() => { order.push(name); return Promise.resolve(); });
    bridge('ios', { selectionStart: step('start'), selectionChanged: step('changed'), selectionEnd: step('end'), impact: vi.fn() });
    await haptic('selection');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    await haptic('selection');
    expect(order).toEqual(['start', 'changed', 'end', 'start', 'changed']);
  });
});

describe('haptics on the web (navigator.vibrate)', () => {
  it('maps every kind to its vibration pattern', async () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });
    for (const kind of ['selection', 'light', 'medium', 'heavy', 'success', 'warning', 'error']) await haptic(kind);
    expect(vibrate.mock.calls).toEqual([[10], [15], [25], [40], [[15, 40, 15]], [[20, 60, 20]], [[40, 80, 40]]]);
  });

  it('an unknown kind uses the light pattern; no vibrate support does nothing', async () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });
    await expect(haptic('nonsense')).resolves.toBeUndefined();
    expect(vibrate).toHaveBeenCalledWith(15);
    vi.stubGlobal('navigator', {});
    await expect(haptic('light')).resolves.toBeUndefined();
  });

  it('the Haptics setting off silences everything', async () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });
    setHapticsEnabled(false);
    await haptic('heavy');
    expect(vibrate).not.toHaveBeenCalled();
    setHapticsEnabled(true);
    await haptic('heavy');
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
});
