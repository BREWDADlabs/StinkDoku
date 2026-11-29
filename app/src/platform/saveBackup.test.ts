import { afterEach, describe, expect, it, vi } from 'vitest';

// Android: the save is copied (without the server credential) into a second file that Android backs up, so a new
// phone or a reinstall gets the player's progress back. The file that holds the credential stays out of backups.

const DEVICE = 'stinky-dragons-device-v1';
const SAVE = 'stinky-dragons-v2';

function fakePreferences(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    get: ({ key }: { key: string }) => Promise.resolve({ value: map.has(key) ? map.get(key) : null }),
    set: ({ key, value }: { key: string; value: string }) => { map.set(key, value); return Promise.resolve(); },
    remove: ({ key }: { key: string }) => { map.delete(key); return Promise.resolve(); },
  };
}

/** The app's own plugin as Android has it: one backed-up text value. */
function fakeGameServices(initial: string | null = null) {
  let stored = initial;
  return {
    get stored() { return stored; },
    backupSave: vi.fn(({ data }: { data: string }) => { stored = data; return Promise.resolve({}); }),
    restoreSave: vi.fn(() => Promise.resolve({ data: stored })),
  };
}

function stubAndroid(prefs: unknown, gameServices: unknown) {
  vi.stubGlobal('localStorage', undefined);
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { Preferences: prefs, GameServices: gameServices } });
}

async function freshStorage() {
  vi.resetModules();
  return import('./storage');
}

const settle = () => vi.runAllTimersAsync();

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Android save backup', () => {
  it('copies the save into the backed-up file, without the server credential', async () => {
    vi.useFakeTimers();
    const gs = fakeGameServices();
    stubAndroid(fakePreferences({ [DEVICE]: '{"deviceId":"d1","deviceKey":"secret"}' }), gs);
    const { storage } = await freshStorage();
    await storage.init();
    storage.set(SAVE, '{"unlocked":12}');
    await settle();
    expect(gs.backupSave).toHaveBeenCalled();
    const copy = JSON.parse(gs.stored ?? '{}') as { keys: Record<string, string> };
    expect(copy.keys[SAVE]).toBe('{"unlocked":12}');
    expect(copy.keys[DEVICE]).toBeUndefined();
    expect(gs.stored).not.toContain('secret');
  });

  it('a new phone or a reinstall (empty storage) gets the save back from the backup, but no credential', async () => {
    const backup = JSON.stringify({ v: 1, keys: { [SAVE]: '{"unlocked":40}', 'stinky-seen-how': '1' } });
    const prefs = fakePreferences();
    stubAndroid(prefs, fakeGameServices(backup));
    const { storage } = await freshStorage();
    await storage.init();
    expect(JSON.parse(storage.get(SAVE) ?? '{}')).toMatchObject({ unlocked: 40 });
    expect(storage.get('stinky-seen-how')).toBe('1');
    expect(storage.get(DEVICE)).toBeNull();
    expect(prefs._map.get(SAVE)).toBe(storage.get(SAVE));
  });

  it('does not overwrite a phone that already has a save', async () => {
    const backup = JSON.stringify({ v: 1, keys: { [SAVE]: '{"unlocked":40}' } });
    stubAndroid(fakePreferences({ [SAVE]: '{"unlocked":5}' }), fakeGameServices(backup));
    const { storage } = await freshStorage();
    await storage.init();
    expect(storage.get(SAVE)).toBe('{"unlocked":5}');
  });

  it('"Delete my data" empties the backup too, so a deleted save never comes back', async () => {
    vi.useFakeTimers();
    const gs = fakeGameServices(JSON.stringify({ v: 1, keys: { [SAVE]: '{"unlocked":40}' } }));
    stubAndroid(fakePreferences({ [SAVE]: '{"unlocked":40}' }), gs);
    const { storage } = await freshStorage();
    await storage.init();
    storage.clear();
    await settle();
    expect(JSON.parse(gs.stored ?? '{}')).toEqual({ v: 1, keys: {} });
  });

});

describe('Android save backup: delete and restore', () => {
  it('"Delete my data" writes the emptied backup at once, not after the delay', async () => {
    vi.useFakeTimers();
    const gs = fakeGameServices(JSON.stringify({ v: 1, keys: { [SAVE]: '{"unlocked":40}' } }));
    stubAndroid(fakePreferences({ [SAVE]: '{"unlocked":40}' }), gs);
    const { storage } = await freshStorage();
    await storage.init();
    storage.clear();
    expect(gs.backupSave).toHaveBeenCalledTimes(1);
    expect(JSON.parse(gs.stored ?? '{}')).toEqual({ v: 1, keys: {} });
    await settle();
    expect(gs.backupSave).toHaveBeenCalledTimes(1);
  });

  it('a restored save starts with no synced baseline, so its first sync sends everything', async () => {
    const save = { unlocked: 40, stats: { games: 100 }, syncedStats: { games: 95 }, progressUpdatedAt: 7, syncSeq: 3 };
    const backup = JSON.stringify({ v: 1, keys: { [SAVE]: JSON.stringify(save) } });
    stubAndroid(fakePreferences(), fakeGameServices(backup));
    const { storage } = await freshStorage();
    await storage.init();
    const restored = JSON.parse(storage.get(SAVE) ?? '{}') as Record<string, unknown>;
    expect(restored).toMatchObject({ unlocked: 40, stats: { games: 100 }, progressUpdatedAt: 0, syncSeq: 3 });
    expect(restored.syncedStats).toEqual({ games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 });
  });

  it('does nothing on iOS or the web (no backup calls)', async () => {
    vi.useFakeTimers();
    const gs = fakeGameServices();
    vi.stubGlobal('localStorage', undefined);
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { Preferences: fakePreferences(), GameServices: gs } });
    const { storage } = await freshStorage();
    await storage.init();
    storage.set(SAVE, '{"unlocked":1}');
    await settle();
    expect(gs.backupSave).not.toHaveBeenCalled();
  });
});
