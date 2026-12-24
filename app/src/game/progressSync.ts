// Progress sync. Campaign progress and the five synced settings go
// through the server and are merged so nothing is lost. Offline play is untouched: a failed sync is retried by the
// scheduler. Triggers: boot, a win, a settings change, a link, coming back online.
import { effect } from '@preact/signals';
import { applyServerProgress, syncPayload } from '../core/progressLocal';
import type { LocalData, LocalSettings, ProgressBlob } from '../core/progress';
import { routes } from '../platform/apiRoutes';
import { loadCreds } from '../platform/api';
import { createSyncer, type Syncer } from '../platform/sync';
import type { SaveV2, Settings } from '../platform/saveTypes';
import type { GameStore } from './store/types';

export interface SyncDeps {
  putProgress: (progress: unknown, seq: number) => Promise<{ progress?: ProgressBlob | null }>;
  deleteProgress: () => Promise<{ r?: number }>;
  hasIdentity: () => boolean;
  online: () => boolean;
  now: () => number;
  /** Progress was reset on another device: this device was cleared too. */
  onRemoteReset: () => void;
  /** The scheduler's timers (tests pass fakes). */
  syncerOptions?: Partial<Parameters<typeof createSyncer>[0]>;
}

export const realSyncDeps = (onRemoteReset: () => void): SyncDeps => ({
  putProgress: (progress, seq) => routes.putProgress(progress, seq),
  deleteProgress: () => routes.deleteProgress(),
  hasIdentity: () => Boolean(loadCreds()),
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  now: () => Date.now(),
  onRemoteReset,
});

export interface ProgressSync extends Syncer {
  /** The server no longer knew this device: forget what it had, and send everything again. */
  identityReset(): void;
  /** The reply to the next now() is a merged copy (link join, Game Center): take its reset mark without clearing this device. */
  adoptReset(): void;
}

const zeroStats = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
const seqOf = (save: SaveV2): number => Number(save.syncSeq) || 0;

/** The save after folding a server reply in (the reply also moves the stats baseline, so it is always kept). */
function foldReply(save: SaveV2, settings: Settings, reply: ProgressBlob, sent: SaveV2['stats'], adopt = false): { save: SaveV2; settings: Settings; changed: boolean } {
  const data = structuredClone(save) as unknown as LocalData & SaveV2;
  const next: Settings = { ...settings };
  const changed = applyServerProgress(data, next as unknown as LocalSettings, reply, sent, null, adopt);
  data.syncSeq = seqOf(save) + 1;
  return { save: data as unknown as SaveV2, settings: next, changed };
}

export function createProgressSync(store: GameStore, deps: SyncDeps): ProgressSync {
  let serverLevels: ProgressBlob['levels'] | null = null;
  let adoptNext = false;

  async function syncOnce(): Promise<void> {
    // A reset made while offline is told to the server first, so the sync below cannot bring the old progress back.
    if (store.save.peek().resetPending) {
      const reset = await deps.deleteProgress();
      store.updateSave((s) => ({ ...s, ...(reset?.r ? { progressReset: reset.r } : {}), resetPending: false }));
    }
    const before = store.save.peek();
    const sentStats = { ...before.stats };
    const resetBefore = before.progressReset || 0;
    // The baseline must be a progress blob ({ stats }), not the bare stats object: the delta code ignores a bare object
    // and would send the full totals again each time. With the blob only the gain since the last reply is sent.
    const payload = syncPayload(before, store.settings.peek(), { stats: before.syncedStats }, deps.now(), serverLevels);
    const res = await deps.putProgress(payload, seqOf(before));
    if (!res?.progress) return;
    serverLevels = res.progress.levels || null;
    const adopt = adoptNext;
    adoptNext = false;
    const folded = foldReply(store.save.peek(), store.settings.peek(), res.progress, sentStats, adopt);
    store.updateSave(() => folded.save);
    if (folded.changed) store.setSettings(folded.settings);
    if (!adopt && (folded.save.progressReset || 0) !== resetBefore) deps.onRemoteReset();
  }

  const syncer = createSyncer({ run: syncOnce, canRun: () => deps.hasIdentity() && deps.online(), ...deps.syncerOptions });
  return {
    request: () => syncer.request(),
    // The flag is for the one sync that follows adoptReset(): if that sync could not run, it must not stay armed for a
    // later genuine reset from another device.
    now: () => syncer.now().finally(() => void (adoptNext = false)),
    idle: () => syncer.idle(),
    cancel: () => syncer.cancel(),
    get waiting() {
      return syncer.waiting;
    },
    get running() {
      return syncer.running;
    },
    adoptReset() {
      adoptNext = true;
    },
    identityReset() {
      serverLevels = null;
      store.updateSave((s) => ({ ...s, syncedStats: { ...zeroStats }, progressUpdatedAt: 0 }));
      syncer.request();
    },
  };
}

/** What a sync cares about: the unlocked level, the stats and streak, and the five synced settings. */
function syncKey(store: GameStore): string {
  const s = store.save.value;
  const st = store.settings.value;
  return [s.unlocked, s.stats.games, s.streak, st.sound, st.haptics, st.autoShade, st.patterns, st.theme].join('|');
}

/** Syncs shortly after boot and again after a win or a settings change. Returns the stop function. */
export function watchProgressSync(store: GameStore, sync: ProgressSync, win: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = typeof window === 'undefined' ? null : window): () => void {
  let last: string | null = null;
  const stop = effect(() => {
    const key = syncKey(store);
    const changed = last !== null && key !== last;
    last = key;
    if (changed) sync.request();
  });
  const online = (): void => sync.request();
  win?.addEventListener('online', online);
  return () => {
    stop();
    win?.removeEventListener('online', online);
  };
}
