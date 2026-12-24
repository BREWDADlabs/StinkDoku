// Optional platform sign-in: Game Center on iPhone and iPad, Play Games on Android. Everything is optional
// and never blocks play. On iOS an explicit sign-in also lets the server recognize the account and merge any dragon
// that already uses it (the same rules as a link code). Only hashes of platform ids are ever sent.
import { t } from '../brand/strings';
import { gameServices } from '../platform/native';
import { GC_FRIEND_TAG, buildPlatformSync, friendsApi, platformLabel } from '../platform/friends';
import { gameCenterConfirmation, linkApi, linkErrorMessage, type GameCenterIdentity } from '../platform/link';
import type { ProgressSync } from './progressSync';

type Obj = Record<string, unknown>;
type Creds = { deviceId: string; deviceKey: string; nickname: string };

export interface PlatformDeps {
  services: typeof gameServices;
  ensureDevice: () => Promise<Creds>;
  loadCreds: () => Creds | null;
  saveCreds: (creds: Creds) => unknown;
  claim: (identity: GameCenterIdentity) => Promise<{ merged?: boolean; nickname?: string }>;
  syncFriends: (payload: Record<string, unknown>) => Promise<unknown>;
  setSynced: (on: boolean) => void;
  sync: ProgressSync;
  /** Game Center signed in: the leaderboards may now send scores. */
  onSignedIn?: () => void;
}

export type PlatformResult =
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string }
  | { kind: 'signedIn' }
  | { kind: 'connected'; merged: boolean; title: string; text: string };

/** Whether the platform offers sign-in here, and what it is called. Null on the web. */
export async function platformStatus(deps: Pick<PlatformDeps, 'services'>): Promise<{ platform: string; label: string } | null> {
  const st: Obj = await deps.services.isAvailable();
  return st.available === true ? { platform: String(st.platform), label: platformLabel(String(st.platform)) } : null;
}

const mine = (deps: PlatformDeps): string => deps.loadCreds()?.nickname ?? 'a dragon';

function signInFailure(deps: PlatformDeps, label: string, reason: unknown): PlatformResult {
  const message =
    reason === 'not_signed_in'
      ? `Sign in to ${label} on this device first.`
      : reason === 'timeout'
        ? `${label} did not respond. Keep playing as ${mine(deps)}!`
        : `Could not sign in. Keep playing as ${mine(deps)}!`;
  return { kind: 'failed', message };
}

/**
 * Sends friend hashes (never raw ids). A failure is ignored: friends are a bonus. On iOS each friend is hashed by team
 * player id, the id the server verifies through Game Center; the server matches nothing else.
 */
async function shareFriends(deps: PlatformDeps, platform: string, playerId: unknown): Promise<void> {
  try {
    const list = await deps.services.getFriends();
    const key = platform === 'ios' ? 'teamPlayerId' : 'playerId';
    const ids = list.friends.map((f) => String(f[key] ?? '')).filter(Boolean);
    const payload = await buildPlatformSync(platform, String(playerId ?? ''), ids, platform === 'ios' ? GC_FRIEND_TAG : platform);
    if (payload) await deps.syncFriends(payload);
  } catch {
    /* optional */
  }
}

/** Game Center only: Apple's signed identity lets the server merge by account. Null when it could not confirm. */
async function claimGameCenter(deps: PlatformDeps): Promise<{ result: { merged?: boolean; nickname?: string } | null; message?: string }> {
  try {
    // What this device played reaches the server under its own identity first, as when joining by link code: a long
    // history merging into an account that already has stats would otherwise be held to the growth limit of one sync.
    await deps.sync.now().catch(() => false);
    const id = (await deps.services.getIdentity()) as Obj;
    if (!id || id.ok !== true) return { result: null, message: t('msg.gcUnconfirmed') };
    const res = await deps.claim(id as unknown as GameCenterIdentity);
    const creds = deps.loadCreds();
    if (creds && res?.nickname) deps.saveCreds({ ...creds, nickname: res.nickname });
    deps.setSynced(true);
    if (res?.merged) {
      deps.sync.adoptReset(); // the merge holds this device's history: a newer reset mark in it must not wipe it
      await deps.sync.now().catch(() => false);
    }
    return { result: res ?? {} };
  } catch (error) {
    return { result: null, message: linkErrorMessage(error as { code?: string; message?: string }) };
  }
}

export async function platformSignIn(deps: PlatformDeps): Promise<PlatformResult> {
  const status = await platformStatus(deps);
  if (!status) return { kind: 'unavailable', message: t('msg.platformNotSetUp') };
  try {
    if (!deps.loadCreds()) await deps.ensureDevice();
  } catch {
    return { kind: 'failed', message: t('msg.needInternet') };
  }
  const signed: Obj = await deps.services.signIn();
  if (signed.signedIn !== true) return signInFailure(deps, status.label, signed.reason);
  if (status.platform === 'ios') deps.onSignedIn?.();
  // The dragon keeps its assigned name: a platform display name is never used as a nickname.
  if (status.platform !== 'ios') {
    await shareFriends(deps, status.platform, signed.playerId);
    return { kind: 'signedIn' };
  }
  // Game Center: the account is claimed first, so the server knows which account the friend hashes belong to. The
  // friends are shared whether or not the claim worked: they are a bonus, and a failed claim can be tried again.
  const claimed = await claimGameCenter(deps);
  await shareFriends(deps, status.platform, signed.playerId);
  if (!claimed.result) return { kind: 'failed', message: claimed.message ?? 'Could not sync with Game Center right now.' };
  const merged = Boolean(claimed.result.merged);
  return { kind: 'connected', merged, ...gameCenterConfirmation(claimed.result) };
}

export const realPlatformDeps = (sync: ProgressSync, base: { ensureDevice: PlatformDeps['ensureDevice']; loadCreds: PlatformDeps['loadCreds']; saveCreds: PlatformDeps['saveCreds']; setSynced: PlatformDeps['setSynced'] }): PlatformDeps => ({
  services: gameServices,
  ...base,
  claim: (identity) => linkApi.platform(identity) as Promise<{ merged?: boolean; nickname?: string }>,
  syncFriends: (payload) => friendsApi.syncPlatform(payload),
  sync,
});
