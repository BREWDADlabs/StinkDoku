// The app's one live inbox, built at boot. The inbox itself always exists, so screens can
// read its signals; the socket behind it is opened only for a device that already has a credential. A player who
// has never used an online feature has none, and nothing is opened for them.
import { routes } from '../../platform/apiRoutes';
import { showToast } from '../../brand/ui';
import type { H2hSession } from '../h2h/session';
import type { Nav } from '../nav';
import type { GameStore } from '../store/types';
import { createInbox, realInboxDeps, type Inbox, type InboxDeps } from './inbox';
import { createInviteFlow, type FlowApi, type InviteFlow } from './inviteFlow';
import { parking } from './parked';

let current: Inbox | null = null;

/** The app's inbox (set at boot). */
export function inbox(): Inbox {
  if (!current) throw new Error('The live inbox is not set up yet');
  return current;
}

export const inboxOrNull = (): Inbox | null => current;

export function setInbox(next: Inbox | null): void {
  current?.dispose();
  current = next;
}

/** Boot: builds the inbox and, only when this device has a credential, opens its socket. */
export function startLive(deps: InboxDeps = realInboxDeps()): Inbox {
  const box = createInbox(deps);
  setInbox(box);
  if (deps.hasCreds()) box.start();
  return box;
}

let flow: InviteFlow | null = null;

/** The app's invitation flow (set at boot): the pop-up, Join, the challenger's side and the match exit hook. */
export function inviteFlow(): InviteFlow {
  if (!flow) throw new Error('The invitation flow is not set up yet');
  return flow;
}

export const inviteFlowOrNull = (): InviteFlow | null => flow;

export function setInviteFlow(next: InviteFlow | null): void {
  flow?.dispose();
  flow = next;
}

const realFlowApi: FlowApi = {
  accept: (code) => routes.acceptChallenge(code),
  decline: (code) => routes.declineChallenge(code),
  defer: (code) => routes.deferChallenge(code),
  shown: (code) => routes.challengeShown(code),
  cancel: (code) => routes.cancelChallenge(code),
  challenge: (friendId, n) => routes.h2hChallenge(friendId, n),
};

/** Boot: the invitation flow on the real inbox, parking service, match session and routes. */
export function startInvites(store: GameStore, nav: Nav, session: () => H2hSession): InviteFlow {
  const next = createInviteFlow({ store, nav, inbox: inbox(), parking, session, api: realFlowApi, say: showToast });
  setInviteFlow(next);
  return next;
}
