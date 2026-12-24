// Identity and account actions: nickname, link codes and devices, Reset progress, Delete my data.
// Every action takes its helpers as `deps` so tests run without a network; `realIdentityDeps` is the app's own.
import { t } from '../brand/strings';
import { CAMPAIGN_VERSION } from '../core/progress';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { ensureDevice, loadCreds, recoverIdentity, saveCreds } from '../platform/api';
import { routes } from '../platform/apiRoutes';
import { linkApi, linkErrorMessage, normalizeLinkCode, isLinkCode } from '../platform/link';
import { notify, platform } from '../platform/native';
import { clearSceneLocalData } from '../platform/scenes';
import { storage } from '../platform/storage';
import { KEY_TAPHINT } from '../core/taphint';
import { STORAGE_KEY as LEADERBOARDS_KEY } from '../platform/leaderboardBoards';
import { TAB_KEY } from './live/parkedOwner';
import type { LinkDevices, NicknameOptions } from '../platform/apiTypes';
import type { ProgressSync } from './progressSync';
import type { GameStore } from './store/types';

export interface IdentityDeps {
  ensureDevice: (nickname?: string | null) => Promise<{ deviceId: string; deviceKey: string; nickname: string }>;
  loadCreds: () => { deviceId: string; deviceKey: string; nickname: string } | null;
  saveCreds: (creds: { deviceId: string; deviceKey: string; nickname: string }) => unknown;
  recoverIdentity: () => Promise<unknown>;
  routes: Pick<typeof routes, 'setNickname' | 'randomNickname' | 'nicknameOptions' | 'deleteDevice' | 'deleteProgress'>;
  link: typeof linkApi;
  cancelReminder: () => Promise<unknown>;
  clearStorage: () => void;
  clearScenes: () => Promise<void>;
  setSynced: (on: boolean) => void;
  sync: ProgressSync;
  /** Starts a fresh game at level 1 after a reset or delete. */
  restart: () => void;
}

export interface Outcome {
  ok: boolean;
  /** What to tell the player. */
  message: string;
}

const fail = (message: string): Outcome => ({ ok: false, message });
type ErrorLike = { code?: string; message?: string } | null | undefined;

export async function nicknameOptions(deps: Pick<IdentityDeps, 'routes'>): Promise<NicknameOptions | null> {
  try {
    return await deps.routes.nicknameOptions();
  } catch {
    return null;
  }
}

/** Sets this device's nickname (registering the device first when it has none yet). */
export async function chooseNickname(deps: IdentityDeps, name: string): Promise<Outcome> {
  try {
    const creds = deps.loadCreds();
    if (!creds) {
      await deps.ensureDevice(name);
      deps.sync.request(); // a device with an identity can send what was played before it had one
    } else {
      const res = await deps.routes.setNickname(name);
      deps.saveCreds({ ...creds, nickname: res.nickname || name });
    }
    return { ok: true, message: t('msg.youAre', { name: deps.loadCreds()?.nickname ?? name }) };
  } catch (error) {
    return fail((error as ErrorLike)?.code === 'bad_nickname' ? 'That name is not allowed. Try another.' : 'Could not save that name.');
  }
}

export async function randomNickname(deps: IdentityDeps): Promise<Outcome> {
  try {
    const res = await deps.routes.randomNickname();
    return await chooseNickname(deps, res.nickname);
  } catch {
    return fail(t('msg.nameFetchFail'));
  }
}

/**
 * A fresh link code to type on the other device. Registers this device first when needed, and syncs before the code is
 * made so what was played so far is on the server when the other device joins (a sync that cannot run does not stop the code).
 */
export async function showLinkCode(deps: IdentityDeps): Promise<{ code: string; expiresAt: number } | Outcome> {
  try {
    if (!deps.loadCreds()) await deps.ensureDevice(null);
    await deps.sync.now().catch(() => false);
    return await deps.link.createCode();
  } catch (error) {
    return fail(linkErrorMessage(error as ErrorLike));
  }
}

/** Joins the dragon the code belongs to, then syncs so the merged progress arrives. */
export async function joinLinkCode(deps: IdentityDeps, input: string): Promise<Outcome & { nickname?: string }> {
  const code = normalizeLinkCode(input);
  if (!isLinkCode(code)) return fail(t('msg.linkCodeLength'));
  try {
    if (!deps.loadCreds()) await deps.ensureDevice(null);
    // What this device played reaches the server under its own identity first: a long history joining an account that
    // already has stats would otherwise be held to the growth limit of a single sync.
    await deps.sync.now().catch(() => false);
    const res = await deps.link.join(code);
    const creds = deps.loadCreds();
    if (creds && res?.nickname) deps.saveCreds({ ...creds, nickname: res.nickname });
    deps.setSynced(true);
    deps.sync.adoptReset(); // the merge is a union holding this device's history: a newer reset mark in it must not wipe it
    await deps.sync.now().catch(() => false); // joined: the merge arrives with the next sync if this one cannot run
    const nickname = res?.nickname || deps.loadCreds()?.nickname || 'a dragon';
    return { ok: true, message: t('msg.linked', { name: nickname }), nickname };
  } catch (error) {
    return fail(linkErrorMessage(error as ErrorLike));
  }
}

export async function listDevices(deps: IdentityDeps): Promise<LinkDevices | Outcome> {
  try {
    if (!deps.loadCreds()) await deps.ensureDevice(null);
    return await deps.link.devices();
  } catch (error) {
    return fail(linkErrorMessage(error as ErrorLike));
  }
}

/** Unlinks a device. Unlinking this one gives it a new online identity and keeps its progress. */
export async function unlinkDevice(deps: IdentityDeps, id: string): Promise<Outcome> {
  try {
    const res = await deps.link.unlink(id);
    if (res?.self) await deps.recoverIdentity();
    return { ok: true, message: t('msg.unlinked') };
  } catch (error) {
    return fail(linkErrorMessage(error as ErrorLike));
  }
}

const emptyExtrasKeepingPrefs = (store: GameStore): ReturnType<typeof defaultExtras> => ({ ...defaultExtras(), prefs: store.extras.peek().prefs });

/** Clears levels, flames, streak and stats here, and on every linked device when online. Settings are kept. */
export async function resetProgress(store: GameStore, deps: IdentityDeps): Promise<Outcome> {
  // A reset waits for the server only when this device has an online identity to tell: one made with none would later
  // fire on whatever account the device joins. The stamp keeps the next launch from taking the blank save for an old campaign.
  store.updateSave(() => ({ ...defaultSave(), campaignVersion: CAMPAIGN_VERSION, progressReset: store.save.peek().progressReset, resetPending: Boolean(deps.loadCreds()) }), { reset: true });
  store.updateExtras(() => emptyExtrasKeepingPrefs(store));
  deps.restart();
  // A sync that is waiting or running would put the old progress back on the server after the delete.
  deps.sync.cancel();
  await deps.sync.idle();
  if (deps.loadCreds()) {
    try {
      const reset = await deps.routes.deleteProgress();
      store.updateSave((s) => ({ ...s, ...(reset?.r ? { progressReset: reset.r } : {}), resetPending: false }));
      return { ok: true, message: t('msg.resetEverywhere') };
    } catch {
      /* offline: resetPending stays set, and the next sync sends the reset first */
    }
  }
  return { ok: true, message: t('msg.resetHere') };
}

/** Removes the online dragon, everything on this device, and the downloaded pictures. */
export async function deleteMyData(store: GameStore, deps: IdentityDeps): Promise<Outcome> {
  // A sync that is waiting or running would put the old progress back on the server after the delete (or race it).
  deps.sync.cancel();
  await deps.sync.idle();
  // With no online identity, or one the server no longer knows (deleted from another linked device), there is
  // nothing to remove there: the data on this device still goes.
  if (deps.loadCreds()) {
    try {
      await deps.routes.deleteDevice();
    } catch (error) {
      if ((error as ErrorLike)?.code !== 'bad_auth') return fail('Could not delete right now.');
    }
  }
  await deps.cancelReminder();
  deps.sync.cancel();
  deps.clearStorage();
  await deps.clearScenes();
  store.updateSave(() => ({ ...defaultSave(), campaignVersion: CAMPAIGN_VERSION }), { reset: true });
  store.updateExtras(() => defaultExtras());
  store.setSettings(defaultSettings());
  deps.restart();
  return { ok: true, message: t('msg.dataDeleted') };
}

/** Keys outside the storage adapter that Delete my data also removes (they are plain localStorage / sessionStorage, on the apps too). */
export function removeLeftovers(): void {
  for (const key of [KEY_TAPHINT, LEADERBOARDS_KEY]) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* storage unavailable */
    }
  }
  try {
    sessionStorage.removeItem(TAB_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function realIdentityDeps(sync: ProgressSync, restart: () => void): IdentityDeps {
  return {
    ensureDevice: (nickname) => ensureDevice(nickname ?? null, platform),
    loadCreds: () => loadCreds(),
    saveCreds: (creds) => saveCreds(creds),
    recoverIdentity: () => recoverIdentity(),
    routes,
    link: linkApi,
    cancelReminder: () => notify.cancelDaily(),
    clearStorage: () => {
      storage.clear();
      removeLeftovers();
    },
    clearScenes: () => clearSceneLocalData({ storage: window.localStorage, caches: typeof caches === 'undefined' ? undefined : caches }),
    setSynced: (on) => (on ? storage.set('stinky-synced', '1') : storage.remove('stinky-synced')),
    sync,
    restart,
  };
}
