// Fakes shared by the inbox tests: the real live client on a fake socket, and list routes that count calls.
import type { Challenge, ChallengeList, FriendsList, OutgoingChallenge } from '../../platform/apiTypes';
import { createLiveClient } from '../../platform/liveClient';
import { fakeLive, type FakeLive } from '../../platform/liveKit';
import { createInbox, type Inbox } from './inbox';

export interface InboxBench {
  inbox: Inbox;
  live: FakeLive;
  /** How often each list route was asked. */
  asked: { challenges: number; friends: number };
  /** What the list routes answer. */
  lists: { challenges: ChallengeList; friends: FriendsList };
}

export const invite = (roomCode: string, from = 'Zippy', over: Partial<Challenge> = {}): Challenge => ({
  roomCode,
  n: 6,
  fromId: `id-${from}`,
  fromNickname: from,
  createdAt: 1000,
  expiresAt: Date.now() + 540_000,
  state: 'pending',
  shownAt: null,
  ...over,
});

export const outgoing = (roomCode: string, over: Partial<OutgoingChallenge> = {}): OutgoingChallenge => ({
  roomCode,
  n: 6,
  toId: 'id-Momo',
  toNickname: 'Momo',
  createdAt: 1000,
  expiresAt: Date.now() + 540_000,
  status: 'sent',
  ...over,
});

/** An inbox on the real live client, which talks to a fake ticket route and a fake socket. */
export function inboxBench(): InboxBench {
  const live = fakeLive();
  const bench: InboxBench = {
    live,
    asked: { challenges: 0, friends: 0 },
    lists: { challenges: { challenges: [], outgoing: [] }, friends: { friendCode: 'ABC234', friends: [], pendingChallenges: 0 } },
    inbox: null as unknown as Inbox,
  };
  bench.inbox = createInbox({
    connect: (handlers) => createLiveClient(live.deps, handlers),
    hasCreds: () => live.creds,
    async challenges() {
      bench.asked.challenges += 1;
      return bench.lists.challenges;
    },
    async friends() {
      bench.asked.friends += 1;
      return bench.lists.friends;
    },
    onPause: live.deps.onPause,
    onResume: live.deps.onResume,
  });
  return bench;
}
