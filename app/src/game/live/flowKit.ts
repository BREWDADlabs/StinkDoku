// Fakes shared by the invitation tests: a tab of the parked-game kit (store, nav stack and parking on a
// pretend device), the real match session on a fake room socket, an inbox the test fills by hand, and invitation
// routes that write down the order they were called in.
import { signal } from '@preact/signals';
import type { Challenge } from '../../platform/apiTypes';
import type { LiveStatus } from '../../platform/liveClient';
import { MATCH, seat, sessionBench, type FakeRoom } from '../h2h/sessionKit';
import type { H2hSession } from '../h2h/session';
import type { FriendState, Inbox, Need, Outgoing } from './inbox';
import { createInviteFlow, type FlowApi, type InviteFlow } from './inviteFlow';
import { newDisk, openTab, type Disk, type Tab } from './parkedKit';

export interface FakeInbox extends Inbox {
  /** The screens that are subscribed right now. */
  watching: Need[];
}

export function fakeInbox(): FakeInbox {
  const box: FakeInbox = {
    invites: signal<Challenge[]>([]),
    outgoing: signal<Outgoing | null>(null),
    friends: signal<Record<string, FriendState>>({}),
    status: signal<LiveStatus>('open'),
    foreground: signal(true),
    watching: [],
    start: () => undefined,
    watch(need) {
      box.watching.push(need);
      return () => void box.watching.splice(box.watching.indexOf(need), 1);
    },
    remove(roomCode) {
      box.invites.value = box.invites.value.filter((i) => i.roomCode !== roomCode);
    },
    setOutgoing(next) {
      box.outgoing.value = next;
    },
    mark: () => 0,
    sync(lists) {
      if (box.status.value === 'off') return;
      if (lists.challenges) box.invites.value = lists.challenges.challenges;
      if (lists.friends) box.friends.value = Object.fromEntries(lists.friends.friends.map((f) => [f.id, f.state ?? null]));
    },
    dispose: () => undefined,
  };
  return box;
}

/** What the server would answer with a refusal: 409 with the state that won, 410 for one that ran out. */
export const refusal = (status: 409 | 410 | 404, state?: string): unknown => ({ status, code: status === 410 ? 'invite_expired' : status === 409 ? 'invite_conflict' : 'no_challenge', body: state ? { state } : null });

export interface FlowBench {
  disk: Disk;
  tab: Tab;
  inbox: FakeInbox;
  flow: InviteFlow;
  session: H2hSession;
  rooms: FakeRoom[];
  room(): FakeRoom;
  /** Every park, restore and invitation request, in the order they were made. */
  log: string[];
  /** Every message shown to the player. */
  said: string[];
  /** Set one to make that route fail with it. */
  fails: { accept?: unknown; challenge?: unknown };
  /** Set one to make that route answer only when the test lets it (a slow network). */
  slow: { accept?: Promise<void>; challenge?: Promise<void> };
}

export function flowBench(game: { disk: Disk; tab: Tab } = (() => {
  const disk = newDisk();
  return { disk, tab: openTab(disk) };
})()): FlowBench {
  const { disk, tab } = game;
  const log: string[] = [];
  const said: string[] = [];
  const fails: FlowBench['fails'] = {};
  const slow: FlowBench['slow'] = {};
  const note = (what: string) => async (code: string): Promise<unknown> => void log.push(`${what} ${code}`);
  const api: FlowApi = {
    async accept(code) {
      log.push(`accept ${code}`);
      await slow.accept;
      if (fails.accept) throw fails.accept;
      return { state: 'accepted', roomCode: code, n: 6 };
    },
    decline: note('decline'),
    defer: note('defer'),
    shown: note('shown'),
    cancel: note('cancel'),
    async challenge(friendId) {
      log.push(`challenge ${friendId}`);
      await slow.challenge;
      if (fails.challenge) throw fails.challenge;
      return { roomCode: 'NEW234' };
    },
  };
  const { park, restore } = tab.parking;
  tab.parking.park = (o) => (log.push('park'), park(o));
  tab.parking.restore = () => (log.push('restore'), restore());
  const inbox = fakeInbox();
  const holder: { flow: InviteFlow | null } = { flow: null };
  const match = sessionBench({ store: tab.store, say: (text) => void said.push(text), onExit: (exit) => void holder.flow?.onExit(exit) });
  const flow = createInviteFlow({ store: tab.store, nav: tab.nav, inbox, parking: () => tab.parking, session: () => match.session, api, say: (text) => void said.push(text) });
  holder.flow = flow;
  return { disk, tab, inbox, flow, session: match.session, rooms: match.rooms, room: match.room, log, said, fails, slow };
}

/** The room seats both players and plays a match to its result. */
export function playTheMatch(room: FakeRoom, mySlot: number): void {
  room.serve({ type: 'welcome', roomCode: 'ABC234', you: { slot: mySlot, nickname: 'Me' }, phase: 'lobby', players: [seat(1, mySlot === 1 ? 'Me' : 'Zippy'), seat(2, mySlot === 2 ? 'Me' : 'Zippy')], challenge: true });
  room.serve({ type: 'countdown', startsAt: 1, n: 6, regions: MATCH.regions });
  room.serve({ type: 'start', startedAt: 2 });
  room.serve({ type: 'game_over', winner: 1, reason: 'solved' });
}
