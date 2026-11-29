import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeProgress, normalizeProgress } from '../../../src/shared/progress.js';
import { CAMPAIGN_VERSION, type ProgressBlob } from '../core/progress';
import type { SaveV2 } from '../platform/saveTypes';

// A save restored from the Android backup on a new phone (or after a reinstall) comes back without the server
// credential, so the phone registers as a new device with nothing on the server. Its first sync must send the whole
// save, not only the part that was not yet synced on the old phone, or the stats shrink to that part.

const DEVICE = 'stinky-dragons-device-v1';

function fakePreferences() {
  const map = new Map<string, string>();
  return {
    get: ({ key }: { key: string }) => Promise.resolve({ value: map.has(key) ? map.get(key) : null }),
    set: ({ key, value }: { key: string; value: string }) => (map.set(key, value), Promise.resolve()),
    remove: ({ key }: { key: string }) => (map.delete(key), Promise.resolve()),
  };
}

/** The app's own plugin as Android has it: one backed-up text value that outlives the app's other data. */
function fakeGameServices() {
  let stored: string | null = null;
  return {
    backupSave: ({ data }: { data: string }) => ((stored = data), Promise.resolve({})),
    restoreSave: () => Promise.resolve({ data: stored }),
  };
}

/** One phone: fresh copies of the storage, save and sync modules on an Android bridge with its own Preferences. */
async function phone(gameServices: ReturnType<typeof fakeGameServices>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', undefined);
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { Preferences: fakePreferences(), GameServices: gameServices } });
  const { storage } = await import('../platform/storage');
  await storage.init();
  const save = await import('../platform/save');
  const { createGameStore } = await import('./store/store');
  const { createProgressSync } = await import('./progressSync');
  return { storage, save, createGameStore, createProgressSync };
}

/** The server's merge (src/shared/progress.js) for one player that starts with nothing stored. */
function fakeServer() {
  let stored: ProgressBlob | null = null;
  return {
    putProgress: vi.fn(async (progress: unknown) => {
      stored = mergeProgress(stored, normalizeProgress(progress), { reset: true }) as ProgressBlob;
      return { progress: stored };
    }),
  };
}

const STATS = ['games', 'stars', 'bestStreak', 'totalTime', 'wins'] as const;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The old phone: a save that has synced most of its stats, written by the game, then copied by the backup. */
async function oldPhoneWrites(backup: ReturnType<typeof fakeGameServices>): Promise<SaveV2> {
  const old = await phone(backup);
  const played: SaveV2 = {
    ...old.save.defaultSave(),
    campaignVersion: CAMPAIGN_VERSION,
    unlocked: 60,
    levels: Object.fromEntries(Array.from({ length: 59 }, (_, i) => [i + 1, { done: true, stars: 3, seconds: 20 }])),
    streak: 4,
    lastDaily: '2026-11-27',
    stats: { games: 100, stars: 250, bestStreak: 9, totalTime: 36000, wins: 900 },
    syncedStats: { games: 95, stars: 240, bestStreak: 9, totalTime: 35000, wins: 860 },
    progressUpdatedAt: 1_700_000_000_000,
    syncSeq: 40,
  } as SaveV2;
  old.storage.set(DEVICE, '{"deviceId":"old","deviceKey":"old-key"}');
  expect(old.save.writeSave(played)).toBe(true);
  await vi.runAllTimersAsync();
  return played;
}

/** The new phone: empty storage, so the backed-up copy is restored; no credential, so it syncs as a new device. */
async function newPhone(backup: ReturnType<typeof fakeGameServices>, server: ReturnType<typeof fakeServer>) {
  const fresh = await phone(backup);
  expect(fresh.save.loadCreds()).toBeNull();
  const { openSave, writeSave, loadSettings, writeSettings, loadExtras, writeExtras } = fresh.save;
  const store = fresh.createGameStore({ persistence: { loadSave: openSave, writeSave, loadSettings, writeSettings, loadExtras, writeExtras } });
  const sync = fresh.createProgressSync(store, {
    putProgress: server.putProgress,
    deleteProgress: async () => ({}),
    hasIdentity: () => true,
    online: () => true,
    now: () => 1_800_000_000_000,
    onRemoteReset: () => undefined,
    syncerOptions: { debounceMs: 0 },
  });
  return { store, sync };
}

describe('a save restored from the Android backup keeps its stats when it syncs', () => {
  it('100 games, 95 of them synced on the old phone: still 100 after the first and the second sync', async () => {
    vi.useFakeTimers();
    const backup = fakeGameServices();
    const played = await oldPhoneWrites(backup);
    const server = fakeServer();
    const { store, sync } = await newPhone(backup, server);
    const before = { ...store.save.peek().stats };
    expect(before).toEqual(played.stats);
    expect(Object.keys(store.save.peek().levels)).toHaveLength(59);

    await sync.now();
    const afterFirst = store.save.peek();
    for (const key of STATS) expect(afterFirst.stats[key], `${key} after the first sync`).toBeGreaterThanOrEqual(before[key]);
    expect(Object.keys(afterFirst.levels)).toHaveLength(59);
    expect(afterFirst.unlocked).toBe(60);

    await sync.now();
    expect(store.save.peek().stats, 'the second sync adds nothing').toEqual(before);
    expect(server.putProgress).toHaveBeenCalledTimes(2);
  });
});
