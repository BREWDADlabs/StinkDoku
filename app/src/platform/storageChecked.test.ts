// The checked writes used for the parked game (Friends Live): a write only counts when the value can be read
// back from the backing store itself (localStorage on the web, Preferences in the apps), not from the memory cache.
import { afterEach, describe, expect, it, vi } from 'vitest';

const KEY = 'stinky-dragons-parked-v1';

interface FakeStore {
  map: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function fakeLocalStorage(o: { onSet?: (key: string, value: string, map: Map<string, string>) => void; onRemove?: (key: string) => void } = {}): FakeStore {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem(key, value) {
      if (o.onSet) o.onSet(key, value, map);
      else map.set(key, value);
    },
    removeItem(key) {
      if (o.onRemove) o.onRemove(key);
      else map.delete(key);
    },
  };
}

function fakePreferences(o: { store?: (value: string) => string; failSet?: boolean } = {}) {
  const map = new Map<string, string>();
  return {
    map,
    get: ({ key }: { key: string }) => Promise.resolve({ value: map.get(key) ?? null }),
    set: ({ key, value }: { key: string; value: string }) => {
      if (o.failSet) return Promise.reject(new Error('disk full'));
      map.set(key, o.store ? o.store(value) : value);
      return Promise.resolve();
    },
    remove: ({ key }: { key: string }) => {
      map.delete(key);
      return Promise.resolve();
    },
  };
}

async function freshStorage(init = true) {
  vi.resetModules();
  const mod = await import('./storage');
  if (init) await mod.storage.init();
  return mod;
}

afterEach(() => vi.unstubAllGlobals());

describe('the parked key', () => {
  it('is a managed key, with its -corrupt copy, and "Delete my data" removes both', async () => {
    const ls = fakeLocalStorage();
    ls.map.set(KEY, 'a').set(`${KEY}-corrupt`, 'b');
    vi.stubGlobal('localStorage', ls);
    const { storage, PARKED_KEY, PARKED_CORRUPT_KEY } = await freshStorage();
    expect(PARKED_KEY).toBe(KEY);
    expect(PARKED_CORRUPT_KEY).toBe(`${KEY}-corrupt`);
    expect(storage.KEYS).toContain(KEY);
    expect(storage.KEYS).toContain(`${KEY}-corrupt`);
    expect(storage.get(KEY)).toBe('a');
    storage.clear();
    // Only the reset epoch stays: it tells an older tab that everything was deleted.
    expect([...ls.map.keys()]).toEqual(['stinky-dragons-epoch-v1']);
  });

  it('leaves the old keys in the list exactly as they were', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage());
    const { storage } = await freshStorage();
    expect(storage.KEYS.slice(0, 2)).toEqual(['stinky-dragons-v2', 'stinky-dragons-settings-v2']);
    expect(storage.KEYS).toContain('stinky-dragons-extra-v1');
  });
});

describe('checked writes on the web (localStorage)', () => {
  it('a good write is stored, readable from the backing store and from the cache', async () => {
    const ls = fakeLocalStorage();
    vi.stubGlobal('localStorage', ls);
    const { storage, setChecked, readBacking } = await freshStorage();
    expect(await setChecked(KEY, '{"v":1}')).toBe(true);
    expect(ls.map.get(KEY)).toBe('{"v":1}');
    expect(await readBacking(KEY)).toBe('{"v":1}');
    expect(storage.get(KEY)).toBe('{"v":1}');
  });

  it('QuotaExceededError: reports false, stores nothing, and does not throw', async () => {
    const ls = fakeLocalStorage({
      onSet() {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      },
    });
    vi.stubGlobal('localStorage', ls);
    const { storage, setChecked } = await freshStorage();
    expect(await setChecked(KEY, 'x'.repeat(1000))).toBe(false);
    expect(ls.map.has(KEY)).toBe(false);
    expect(storage.get(KEY)).toBeNull(); // the cache does not claim a value the device does not have
  });

  it('a value that is stored cut short reads back different: reports false', async () => {
    const ls = fakeLocalStorage({ onSet: (key, value, map) => void map.set(key, value.slice(0, 10)) });
    vi.stubGlobal('localStorage', ls);
    const { storage, setChecked } = await freshStorage();
    expect(await setChecked(KEY, 'abcdefghijklmnopqrstuvwxyz')).toBe(false);
    expect(storage.get(KEY)).toBe('abcdefghij'); // the cache shows what the device really holds
  });

  it('a write that silently does nothing reports false', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage({ onSet: () => undefined }));
    const { setChecked } = await freshStorage();
    expect(await setChecked(KEY, 'abc')).toBe(false);
  });
});

describe('checked writes on the web, the edges', () => {
  it('no localStorage at all reports false', async () => {
    vi.stubGlobal('localStorage', undefined);
    const { setChecked, readBacking } = await freshStorage();
    expect(await setChecked(KEY, 'abc')).toBe(false);
    expect(await readBacking(KEY)).toBeNull();
  });

  it('nothing is written before storage has loaded', async () => {
    const ls = fakeLocalStorage();
    vi.stubGlobal('localStorage', ls);
    const { setChecked } = await freshStorage(false);
    expect(await setChecked(KEY, 'abc')).toBe(false);
    expect(ls.map.size).toBe(0);
  });

  it('readBacking sees what another tab wrote, which the cache does not', async () => {
    const ls = fakeLocalStorage();
    vi.stubGlobal('localStorage', ls);
    const { storage, readBacking } = await freshStorage();
    ls.map.set(KEY, 'from another tab');
    expect(storage.get(KEY)).toBeNull();
    expect(await readBacking(KEY)).toBe('from another tab');
  });

  it('removeChecked removes it, and reports false when the key is still there', async () => {
    const ls = fakeLocalStorage();
    vi.stubGlobal('localStorage', ls);
    const first = await freshStorage();
    await first.setChecked(KEY, 'abc');
    expect(await first.removeChecked(KEY)).toBe(true);
    expect(ls.map.has(KEY)).toBe(false);
    expect(first.storage.get(KEY)).toBeNull();

    const stuck = fakeLocalStorage({ onRemove: () => undefined });
    vi.stubGlobal('localStorage', stuck);
    const second = await freshStorage();
    await second.setChecked(KEY, 'abc');
    expect(await second.removeChecked(KEY)).toBe(false);
    expect(second.storage.get(KEY)).toBe('abc');
  });
});

describe('checked writes in the apps (Preferences)', () => {
  const native = (prefs: unknown): void => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { Preferences: prefs } });
    vi.stubGlobal('localStorage', fakeLocalStorage());
  };

  it('a good write is awaited, read back from Preferences and cached', async () => {
    const prefs = fakePreferences();
    native(prefs);
    const { storage, setChecked, readBacking, removeChecked } = await freshStorage();
    expect(await setChecked(KEY, '{"v":1}')).toBe(true);
    expect(prefs.map.get(KEY)).toBe('{"v":1}');
    expect(await readBacking(KEY)).toBe('{"v":1}');
    expect(storage.get(KEY)).toBe('{"v":1}');
    expect(await removeChecked(KEY)).toBe(true);
    expect(prefs.map.has(KEY)).toBe(false);
  });

  it('a failed or cut-short Preferences write reports false', async () => {
    native(fakePreferences({ failSet: true }));
    expect(await (await freshStorage()).setChecked(KEY, 'abc')).toBe(false);
    native(fakePreferences({ store: (value) => value.slice(0, 2) }));
    const { storage, setChecked } = await freshStorage();
    expect(await setChecked(KEY, 'abcdef')).toBe(false);
    expect(storage.get(KEY)).toBe('ab');
  });
});
