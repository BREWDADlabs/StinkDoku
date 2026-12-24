import { describe, expect, it, vi } from 'vitest';
import { CAMPAIGN_VERSION, PROGRESS_VERSION, type ProgressBlob } from '../core/progress';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../platform/saveTypes';
import { createProgressSync } from './progressSync';
import { createGameStore } from './store/store';
import { deleteMyData, type IdentityDeps } from './identity';

const blob = (): ProgressBlob => ({
  v: PROGRESS_VERSION, c: CAMPAIGN_VERSION, r: null, unlocked: 1, levels: {}, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 },
  settings: { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system' }, settingsUpdatedAt: 0, updatedAt: 50,
});

function world() {
  const save: SaveV2 = { ...defaultSave(), campaignVersion: CAMPAIGN_VERSION, unlocked: 9, levels: { '1': { done: true, stars: 3, seconds: 30 } } };
  const store = createGameStore({ persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  const log: string[] = [];
  let release: (b: ProgressBlob) => void = () => undefined;
  const sync = createProgressSync(store, {
    putProgress: vi.fn(() => (log.push('put:start'), new Promise<{ progress?: ProgressBlob | null }>((res) => { release = (b) => (log.push('put:reply'), res({ progress: b })); }))),
    deleteProgress: vi.fn(async () => ({ r: 9 })), hasIdentity: () => true, online: () => true, now: () => 1, onRemoteReset: vi.fn(), syncerOptions: { debounceMs: 0 },
  });
  const deps = {
    loadCreds: () => ({ deviceId: 'd', deviceKey: 'k', nickname: 'n' }),
    routes: { deleteDevice: vi.fn(async () => (log.push('deleteDevice'), { deleted: true })) },
    cancelReminder: vi.fn(async () => undefined), clearStorage: vi.fn(() => void log.push('clearStorage')), clearScenes: vi.fn(async () => undefined), sync, restart: vi.fn(),
  } as unknown as IdentityDeps;
  return { store, deps, sync, log, release: (b: ProgressBlob) => release(b) };
}

describe('Delete my data while a progress sync is running', () => {
  it('waits for the sync to finish before the server delete starts', async () => {
    const w = world();
    const syncing = w.sync.now();
    await Promise.resolve();
    const deleting = deleteMyData(w.store, w.deps);
    await Promise.resolve();
    await Promise.resolve();
    expect(w.log).not.toContain('deleteDevice');
    w.release(blob());
    await syncing;
    await deleting;
    expect(w.log).toEqual(['put:start', 'put:reply', 'deleteDevice', 'clearStorage']);
    expect(w.store.save.value.unlocked).toBe(1);
  });
  it('cancels a waiting sync so it cannot run after the delete', async () => {
    const w = world();
    const cancel = vi.spyOn(w.sync, 'cancel');
    await deleteMyData(w.store, w.deps);
    expect(cancel.mock.invocationCallOrder[0]).toBeLessThan((w.deps.routes.deleteDevice as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0] as number);
  });
});
