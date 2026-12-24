import { describe, expect, it, vi } from 'vitest';
import { CAMPAIGN_VERSION, PROGRESS_VERSION, type ProgressBlob } from '../core/progress';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../platform/saveTypes';
import { createProgressSync, watchProgressSync, type SyncDeps } from './progressSync';
import { createGameStore } from './store/store';

const blob = (over: Partial<ProgressBlob> = {}): ProgressBlob => ({
  v: PROGRESS_VERSION,
  c: CAMPAIGN_VERSION,
  r: null,
  unlocked: 1,
  levels: {},
  stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 },
  settings: { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system' },
  settingsUpdatedAt: 0,
  updatedAt: 50,
  ...over,
});

function setup(save: SaveV2 = defaultSave(), reply: ProgressBlob | null = blob(), over: Partial<SyncDeps> = {}) {
  const writes: SaveV2[] = [];
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: (s) => (writes.push(s), true), loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const deps: SyncDeps = {
    putProgress: vi.fn(async () => ({ progress: reply })),
    deleteProgress: vi.fn(async () => ({ r: 9 })),
    hasIdentity: () => true,
    online: () => true,
    now: () => 1000,
    onRemoteReset: vi.fn(),
    syncerOptions: { debounceMs: 0 },
    ...over,
  };
  return { store, deps, sync: createProgressSync(store, deps), writes };
}

describe('progress sync', () => {
  it('sends the change since the last sync with the reply count, then keeps the server copy and bumps the count', async () => {
    const save = defaultSave();
    save.unlocked = 5;
    save.stats = { games: 4, stars: 9, bestStreak: 2, totalTime: 200, wins: 30 };
    save.syncedStats = { games: 1, stars: 2, bestStreak: 1, totalTime: 50, wins: 10 };
    save.syncSeq = 3;
    const { store, deps, sync } = setup(save, blob({ unlocked: 8, stats: { games: 6, stars: 12, bestStreak: 3, totalTime: 300, wins: 45 }, updatedAt: 77 }));
    await sync.now();
    const [payload, seq] = (deps.putProgress as ReturnType<typeof vi.fn>).mock.calls[0] as [ProgressBlob, number];
    expect(seq).toBe(3);
    expect(payload.stats).toMatchObject({ games: 3, stars: 7, totalTime: 150, wins: 20 });
    expect(payload.unlocked).toBe(5);
    expect(store.save.value.unlocked).toBe(8);
    expect(store.save.value.syncedStats).toMatchObject({ games: 6, wins: 45 });
    expect(store.save.value.progressUpdatedAt).toBe(77);
    expect(store.save.value.syncSeq).toBe(4);
  });
  it('a game finished while the request was in flight is kept and sent next time', async () => {
    const { store, sync } = setup(defaultSave(), blob({ stats: { games: 2, stars: 2, bestStreak: 0, totalTime: 20, wins: 5 } }), {
      putProgress: vi.fn(async () => {
        store.updateSave((s) => ({ ...s, stats: { ...s.stats, games: s.stats.games + 1 } }));
        return { progress: blob({ stats: { games: 2, stars: 2, bestStreak: 0, totalTime: 20, wins: 5 } }) };
      }),
    });
    await sync.now();
    expect(store.save.value.stats.games).toBe(3);
  });
});

describe('progress sync after a link join', () => {
  it('a reset mark that arrives through a link join keeps this device: the merged copy already holds its play', async () => {
    const save = defaultSave();
    save.unlocked = 7;
    save.levels = { 3: { done: true, stars: 3, seconds: 20 } };
    save.progressReset = 2;
    const { store, deps, sync } = setup(save, blob({ r: 4, unlocked: 7, levels: { 3: { stars: 3, seconds: 20 } } }));
    sync.adoptReset();
    await sync.now();
    expect(store.save.value.unlocked).toBe(7);
    expect(store.save.value.levels[3]).toMatchObject({ done: true, stars: 3 });
    expect(store.save.value.progressReset).toBe(4);
    expect(deps.onRemoteReset).not.toHaveBeenCalled();
  });
  it('adopting a reset mark is for one sync only: a later reset on a linked device still clears', async () => {
    const save = defaultSave();
    save.unlocked = 7;
    let reply = blob({ r: 4, unlocked: 7 });
    const { store, deps, sync } = setup(save, null, { putProgress: vi.fn(async () => ({ progress: reply })) });
    sync.adoptReset();
    await sync.now();
    reply = blob({ r: 6, unlocked: 1 });
    await sync.now();
    expect(store.save.value.unlocked).toBe(1);
    expect(store.save.value.progressReset).toBe(6);
    expect(deps.onRemoteReset).toHaveBeenCalledOnce();
  });
});

describe('adopting a reset mark when the join sync cannot run', () => {
  it('a join whose sync could not run does not leave it armed: a later reset from another device still clears', async () => {
    const save = defaultSave();
    save.unlocked = 7;
    let online = false;
    const { store, deps, sync } = setup(save, null, { online: () => online, putProgress: vi.fn(async () => ({ progress: blob({ r: 7, unlocked: 1 }) })) });
    sync.adoptReset();
    await sync.now(); // offline: nothing runs
    online = true;
    await sync.now(); // another linked device did Reset progress
    expect(store.save.value.unlocked).toBe(1);
    expect(deps.onRemoteReset).toHaveBeenCalledOnce();
  });
});

describe('progress sync resets and identity', () => {
  it('tells the server about an offline reset first, and clears the pending mark', async () => {
    const save = defaultSave();
    save.resetPending = true;
    const { store, deps, sync } = setup(save);
    await sync.now();
    expect((deps.deleteProgress as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]).toBeLessThan((deps.putProgress as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0] as number);
    expect(store.save.value.resetPending).toBe(false);
    expect(store.save.value.progressReset).toBe(9);
  });
  it('a reset made on another device clears this one and says so', async () => {
    const save = defaultSave();
    save.unlocked = 7;
    const { store, deps, sync } = setup(save, blob({ r: 4, unlocked: 1 }));
    await sync.now();
    expect(store.save.value.unlocked).toBe(1);
    expect(store.save.value.progressReset).toBe(4);
    expect(deps.onRemoteReset).toHaveBeenCalledOnce();
  });
  it('does nothing without an identity or without a connection', async () => {
    const none = setup(defaultSave(), blob(), { hasIdentity: () => false });
    await none.sync.now();
    const off = setup(defaultSave(), blob(), { online: () => false });
    await off.sync.now();
    expect(none.deps.putProgress).not.toHaveBeenCalled();
    expect(off.deps.putProgress).not.toHaveBeenCalled();
  });
  it('after an identity reset the whole progress goes up again, stats included', async () => {
    const save = defaultSave();
    save.stats = { games: 4, stars: 9, bestStreak: 2, totalTime: 200, wins: 30 };
    save.syncedStats = { ...save.stats };
    const { deps, sync } = setup(save);
    sync.identityReset();
    await sync.idle();
    await sync.now();
    const payload = (deps.putProgress as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as ProgressBlob;
    expect(payload.stats).toMatchObject({ games: 4, wins: 30 });
  });
});

describe('watching for changes', () => {
  it('asks for a sync after a win or a synced setting changes, not on the first run', () => {
    const { store, sync } = setup();
    const request = vi.spyOn(sync, 'request');
    const stop = watchProgressSync(store, sync, null);
    expect(request).not.toHaveBeenCalled();
    store.updateSave((s) => ({ ...s, stats: { ...s.stats, games: 1 } }));
    expect(request).toHaveBeenCalledTimes(1);
    store.updateSettings({ theme: 'dark' });
    expect(request).toHaveBeenCalledTimes(2);
    store.updateSettings({ dailyReminder: true });
    expect(request).toHaveBeenCalledTimes(2);
    stop();
  });
});
