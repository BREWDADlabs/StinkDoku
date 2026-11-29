// The account helpers the Settings screen uses (progress sync, identity and platform sign-in), built once at boot.
// Screens read them with accountServices(); tests install fakes with setAccountServices().
import { t } from '../brand/strings';
import { haptic } from '../brand/haptics';
import { showToast } from '../brand/ui';
import { ensureDevice, loadCreds, recoverIdentity, saveCreds } from '../platform/api';
import { routes } from '../platform/apiRoutes';
import { H2HClient } from '../platform/h2hClient';
import { lb } from '../platform/leaderboards';
import { storage } from '../platform/storage';
import { syncAll } from './leaderboardWatch';
import type { GameStore } from './store/types';
import { realFriendsDeps, type FriendsDeps } from './friendsActions';
import { createH2hSession, type H2hSession } from './h2h/session';
import { inviteFlowOrNull } from './live/liveBoot';
import { realRaceDeps, type RaceDeps } from './race/controller';
import { realIdentityDeps, type IdentityDeps } from './identity';
import { realPlatformDeps, type PlatformDeps } from './platformLink';
import type { PrivacyDeps } from './privacy';
import type { ProgressSync } from './progressSync';

export interface AccountServices {
  sync: ProgressSync;
  identity: IdentityDeps;
  platform: PlatformDeps;
  friends: FriendsDeps;
  /** The two Friends Live privacy switches (Friends and Settings). */
  privacy: PrivacyDeps;
  race: RaceDeps;
  h2h: H2hSession;
}

let services: AccountServices | null = null;

export function setAccountServices(next: AccountServices | null): void {
  services = next;
}

export function accountServices(): AccountServices {
  if (!services) throw new Error('account services are not ready');
  return services;
}

/** The match session: the real socket client, room creation, and a new identity when the room does not know this device. */
function realH2h(store: GameStore): H2hSession {
  return createH2hSession({
    store,
    newClient: (handlers) => new H2HClient(handlers),
    createRoom: (n) => routes.h2hCreateRoom(n),
    ensureIdentity: async () => {
      try {
        if (!loadCreds()) await ensureDevice(null, null);
        return true;
      } catch {
        showToast(t('msg.needInternet'));
        return false;
      }
    },
    recover: () => recoverIdentity(),
    say: showToast,
    haptic: (kind) => void haptic(kind),
    // The one exit of every match: the game that was set aside for it is put back from here.
    onExit: (exit) => void inviteFlowOrNull()?.onExit(exit),
  });
}

/** The real helpers around one progress sync. `restart` starts a fresh game after a reset or a delete. */
export function createAccountServices(sync: ProgressSync, restart: () => void, store: GameStore): AccountServices {
  const identity = realIdentityDeps(sync, restart);
  const clear = identity.clearStorage;
  identity.clearStorage = () => {
    clear();
    lb.clearAll();
  };
  const platform = realPlatformDeps(sync, {
    ensureDevice: () => ensureDevice(null, null),
    loadCreds: () => loadCreds(),
    saveCreds: (creds) => saveCreds(creds),
    setSynced: (on) => (on ? storage.set('stinky-synced', '1') : storage.remove('stinky-synced')),
  });
  const friends = realFriendsDeps(async () => (loadCreds() ? null : ensureDevice(null, null)));
  const race = realRaceDeps(async () => (loadCreds() ? null : ensureDevice(null, null)));
  platform.onSignedIn = () => {
    lb.markOptIn();
    void syncAll(store);
  };
  const privacy: PrivacyDeps = {
    hasCreds: () => loadCreds() !== null,
    ensureIdentity: friends.ensureIdentity,
    get: () => routes.getDevice(),
    set: (change) => routes.setPrivacy(change),
  };
  return { sync, identity, platform, friends, privacy, race, h2h: realH2h(store) };
}
