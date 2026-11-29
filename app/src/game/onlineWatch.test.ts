import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { watchOnline } from './onlineWatch';
import { createGameStore } from './store/store';

const make = () =>
  createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
afterEach(() => vi.unstubAllGlobals());

describe('online watch', () => {
  it('follows the online and offline events', () => {
    const store = make();
    const listeners: Record<string, () => void> = {};
    const win = { addEventListener: (t: string, f: () => void) => void (listeners[t] = f), removeEventListener: vi.fn() };
    vi.stubGlobal('navigator', { onLine: true });
    const stop = watchOnline(store, win as never);
    expect(store.online.value.reachable).toBe(true);
    vi.stubGlobal('navigator', { onLine: false });
    listeners.offline?.();
    expect(store.online.value.reachable).toBe(false);
    vi.stubGlobal('navigator', { onLine: true });
    listeners.online?.();
    expect(store.online.value.reachable).toBe(true);
    stop();
    expect(win.removeEventListener).toHaveBeenCalledTimes(2);
  });
  it('starts offline when the device already is', () => {
    vi.stubGlobal('navigator', { onLine: false });
    const store = make();
    watchOnline(store, null);
    expect(store.online.value.reachable).toBe(false);
  });
});
