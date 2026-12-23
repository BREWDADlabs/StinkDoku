import { describe, it, expect, afterEach, vi } from 'vitest';

// storage.ts keeps module-level state (the cache and the ready flag), so each test gets a
// fresh module instance through `vi.resetModules()` and a dynamic import.

function fakeLocalStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    getItem: (key: string) => (map.has(key) ? map.get(key) : null),
    setItem: (key: string, value: unknown) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function fakePreferences(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    get: ({ key }: { key: string }) => Promise.resolve({ value: map.has(key) ? map.get(key) : null }),
    set: ({ key, value }: { key: string; value: string }) => {
      map.set(key, value);
      return Promise.resolve();
    },
    remove: ({ key }: { key: string }) => {
      map.delete(key);
      return Promise.resolve();
    },
  };
}

function stubNative(prefs: unknown) {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { Preferences: prefs } });
}

async function freshStorage() {
  vi.resetModules();
  return import('./storage');
}

async function freshConfig() {
  vi.resetModules();
  return import('./config');
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('storage: web (localStorage)', () => {
  it('init() loads the managed keys, and set/remove write through', async () => {
    const ls = fakeLocalStorage({ 'stinky-dragons-v2': '{"unlocked":3}', 'stinky-seen-how': '1' });
    vi.stubGlobal('localStorage', ls);
    const { storage } = await freshStorage();

    expect(storage.isReady()).toBe(false);
    await storage.init();
    expect(storage.isReady()).toBe(true);
    expect(storage.get('stinky-dragons-v2')).toBe('{"unlocked":3}');
    expect(storage.get('stinky-seen-how')).toBe('1');
    expect(storage.get('stinky-api-base')).toBeNull();

    storage.set('stinky-dragons-v2', '{"unlocked":4}');
    expect(storage.get('stinky-dragons-v2')).toBe('{"unlocked":4}');
    expect(ls.getItem('stinky-dragons-v2')).toBe('{"unlocked":4}');

    storage.remove('stinky-seen-how');
    expect(storage.get('stinky-seen-how')).toBeNull();
    expect(ls.getItem('stinky-seen-how')).toBeNull();
  });

  it('get() falls back to localStorage before init() (module-load reads)', async () => {
    const ls = fakeLocalStorage({ 'stinky-api-base': 'http://10.0.2.2:8787/api/v1' });
    vi.stubGlobal('localStorage', ls);
    const { storage } = await freshStorage();

    expect(storage.isReady()).toBe(false);
    expect(storage.get('stinky-api-base')).toBe('http://10.0.2.2:8787/api/v1');
  });

  it('survives an unavailable localStorage', async () => {
    vi.stubGlobal('localStorage', undefined);
    const { storage } = await freshStorage();
    await storage.init();
    expect(storage.get('stinky-dragons-v2')).toBeNull();
    expect(() => storage.set('stinky-dragons-v2', 'x')).not.toThrow();
    expect(storage.get('stinky-dragons-v2')).toBe('x');
  });
});

describe('storage: native (Preferences)', () => {
  it('init() loads from Preferences, and set/remove write through', async () => {
    const prefs = fakePreferences({ 'stinky-dragons-v2': '{"unlocked":7}', 'stinky-api-base': 'https://x/api/v1' });
    stubNative(prefs);
    vi.stubGlobal('localStorage', fakeLocalStorage());
    const { storage } = await freshStorage();

    await storage.init();
    expect(storage.get('stinky-dragons-v2')).toBe('{"unlocked":7}');
    expect(storage.get('stinky-api-base')).toBe('https://x/api/v1');

    storage.set('stinky-seen-how', '1');
    await tick();
    expect(prefs._map.get('stinky-seen-how')).toBe('1');

    storage.remove('stinky-seen-how');
    await tick();
    expect(prefs._map.has('stinky-seen-how')).toBe(false);
  });

  it('migrates localStorage into empty Preferences on first run', async () => {
    const prefs = fakePreferences();
    const ls = fakeLocalStorage({
      'stinky-dragons-v2': '{"unlocked":5}',
      'stinky-dragons-device-v1': '{"deviceId":"d","deviceKey":"k"}',
    });
    stubNative(prefs);
    vi.stubGlobal('localStorage', ls);
    const { storage } = await freshStorage();

    await storage.init();
    expect(storage.get('stinky-dragons-v2')).toBe('{"unlocked":5}');
    expect(prefs._map.get('stinky-dragons-v2')).toBe('{"unlocked":5}');
    expect(prefs._map.get('stinky-dragons-device-v1')).toBe('{"deviceId":"d","deviceKey":"k"}');
    // The migration is a copy, not a move.
    expect(ls.getItem('stinky-dragons-v2')).toBe('{"unlocked":5}');
  });

  it('does not overwrite existing Preferences with localStorage data', async () => {
    const prefs = fakePreferences({ 'stinky-dragons-v2': '{"unlocked":9}' });
    stubNative(prefs);
    vi.stubGlobal('localStorage', fakeLocalStorage({ 'stinky-dragons-v2': '{"unlocked":1}' }));
    const { storage } = await freshStorage();

    await storage.init();
    expect(storage.get('stinky-dragons-v2')).toBe('{"unlocked":9}');
    expect(prefs._map.get('stinky-dragons-v2')).toBe('{"unlocked":9}');
  });
});

describe('config: API base resolution', () => {
  it('web: same-origin /api/v1, override ignored', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage({ 'stinky-api-base': 'http://10.0.2.2:8787/api/v1' }));
    const config = await freshConfig();
    expect(config.IS_NATIVE).toBe(false);
    expect(config.API_BASE).toBe('/api/v1');
    expect(config.WS_BASE.startsWith('ws')).toBe(true);
  });

  it('native: production origin, then the Preferences override after refreshApiBase()', async () => {
    const prefs = fakePreferences();
    stubNative(prefs);
    vi.stubGlobal('localStorage', fakeLocalStorage());
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, Plugins: { Preferences: prefs } } });
    const config = await freshConfig();

    expect(config.IS_NATIVE).toBe(true);
    expect(config.API_BASE).toBe('https://play.stinkdoku.com/api/v1');

    // Same module registry as config.ts, so it shares the adapter instance.
    const { storage } = await import('./storage');
    storage.set('stinky-api-base', 'http://10.0.2.2:8787/api/v1');
    expect(config.refreshApiBase()).toBe('http://10.0.2.2:8787/api/v1');
    expect(config.WS_BASE).toBe('ws://10.0.2.2:8787/api/v1');
  });

  it('the fallback origin is the workers.dev host of the same Worker', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage());
    const config = await freshConfig();

    // The workers.dev fallback must be the host that serves the deployed Worker
    // (assets and API), not the similar `stinkydragons` subdomain, which belongs to
    // a different account and has no API.
    expect(config.FALLBACK_ORIGIN).toBe('https://stinky-dragons.randy-a03.workers.dev');
    expect(config.FALLBACK_API_BASE).toBe('https://stinky-dragons.randy-a03.workers.dev/api/v1');
    expect(config.FALLBACK_ORIGIN).not.toContain('stinkydragons.workers.dev');
    // The primary origin stays the custom domain.
    expect(config.PRIMARY_API_BASE).toBe('https://play.stinkdoku.com/api/v1');
    expect(config.PUBLIC_URL).toBe('https://play.stinkdoku.com');
  });
});

describe('a Preferences read that fails at launch', () => {
  it('is not taken for an empty phone: nothing is copied over, written or backed up this run', async () => {
    vi.resetModules();
    const writes: string[] = [];
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {}, length: 0, key: () => null, clear() {} });
    const prefs = {
      get: () => Promise.reject(new Error('keychain locked')),
      set: ({ key }: { key: string }) => (writes.push(key), Promise.resolve()),
      remove: ({ key }: { key: string }) => (writes.push(key), Promise.resolve()),
    };
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { Preferences: prefs } });
    const { storage } = await import('./storage');
    await storage.init();
    storage.set(storage.KEYS[0] as string, 'fresh');
    storage.remove(storage.KEYS[0] as string);
    expect(writes).toEqual([]);
  });
});
