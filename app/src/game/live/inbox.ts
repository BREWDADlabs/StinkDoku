// The live inbox: what the hub tells this player, as signals the screens read.
//   invites    invitations to me that are still open
//   outgoing   my own challenge and how far it got (sent, shown, deferred, declined, accepted)
//   friends    what each friend is doing, for the friends who chose to be seen
// The hub's `hello` is the whole truth at that moment, so all three are rebuilt from it on every connect and
// reconnect; the events in between only change one entry. A push can be lost, a hello cannot.
//
// Fallback polling (docs/FRIENDS_PROTOCOL.md section 10) is not a global timer. A screen that needs fresh data says so with
// watch() for as long as it is open, and the lists are fetched (30 s, 60 s, then every 120 s) only while such a
// screen is open AND the socket is down AND the app is in the foreground AND the server has not switched live off.
import { signal, type Signal } from '@preact/signals';
import { routes } from '../../platform/apiRoutes';
import type { Challenge, ChallengeList, FriendsList, OutgoingChallenge } from '../../platform/apiTypes';
import { createLiveClient, realLiveDeps, type LiveClient, type LiveFrame, type LiveHandlers, type LiveStatus } from '../../platform/liveClient';
import { onAppPause, onAppResume } from '../../platform/native';

/** The waits before the first, the second and every later fallback poll. */
const POLL_MS: readonly number[] = [30_000, 60_000, 120_000];
export type FriendState = 'online' | 'match' | null;
/** My own challenge. `away` is known only to this device: the friend showed no state in the list when it was sent. */
export type Outgoing = OutgoingChallenge & { away?: boolean };
/** Which screen is asking: the Friends screen (lists and challenges) or a challenger's waiting screen (challenges). */
export type Need = 'friends' | 'challenge';

/** What a screen's own load returned. */
export interface Loaded {
  challenges?: Pick<ChallengeList, 'challenges'> & Partial<Pick<ChallengeList, 'outgoing'>>;
  friends?: Pick<FriendsList, 'friends'>;
}

export interface InboxDeps {
  connect(handlers: LiveHandlers): LiveClient;
  hasCreds(): boolean;
  challenges(): Promise<ChallengeList>;
  friends(): Promise<FriendsList>;
  onPause(fn: () => void): () => void;
  onResume(fn: () => void): () => void;
  now?(): number;
}

export interface Inbox {
  invites: Signal<Challenge[]>;
  outgoing: Signal<Outgoing | null>;
  friends: Signal<Record<string, FriendState>>;
  status: Signal<LiveStatus>;
  /** False while the app is in the background. Screens use it to stop their own timers. */
  foreground: Signal<boolean>;
  /** Opens the socket, if this device has a credential. */
  start(): void;
  /** A screen that needs live data is open. Call the returned function when it closes. */
  watch(need: Need): () => void;
  /** This device answered that invitation (joined, said not now, or found it gone). */
  remove(roomCode: string): void;
  /** This device just sent that challenge (or, with null, called it off). */
  setOutgoing(next: Outgoing | null): void;
  /** Call before a screen loads the lists itself, and hand the answer to sync() with what the load returned. */
  mark(): number;
  /**
   * A screen loaded the lists itself (the Friends screen when it opens): they are taken like a poll's answer, so
   * the screen and the inbox never disagree. An event that arrived after `since` is newer than the load and stays.
   * Nothing is taken while the server has live features switched off.
   */
  sync(lists: Loaded, since: number): void;
  dispose(): void;
}

const STATUSES: readonly string[] = ['sent', 'shown', 'deferred', 'declined', 'accepted'];
const DOWN: readonly LiveStatus[] = ['connecting', 'waiting', 'poll', 'stopped'];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isInvite = (v: unknown): v is Challenge => isObject(v) && typeof v.roomCode === 'string';
const friendState = (v: unknown): FriendState => (v === 'online' || v === 'match' ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

class LiveInbox implements Inbox {
  readonly invites = signal<Challenge[]>([]);
  readonly outgoing = signal<Outgoing | null>(null);
  readonly friends = signal<Record<string, FriendState>>({});
  readonly status = signal<LiveStatus>('idle');
  readonly foreground = signal(true);
  private readonly client: LiveClient;
  private readonly needs: Need[] = [];
  /** The room of a challenge this device sent and the server has not listed yet. */
  private sentHere: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private step = 0;
  private polling = false;
  /** Counts the events applied, and remembers which invitation list and friend each last one touched. */
  private rev = 0;
  private invitesAt = 0;
  private readonly friendAt = new Map<string, number>();
  private readonly offs: (() => void)[];

  constructor(private readonly deps: InboxDeps) {
    this.client = deps.connect({ frame: (f) => this.onFrame(f), status: (s) => this.onStatus(s) });
    this.offs = [deps.onPause(() => this.setForeground(false)), deps.onResume(() => this.setForeground(true))];
  }

  start(): void {
    this.client.start();
  }

  private onStatus(next: LiveStatus): void {
    this.status.value = next;
    this.schedule();
  }

  private setForeground(on: boolean): void {
    this.foreground.value = on;
    this.schedule();
  }

  private onFrame(frame: LiveFrame): void {
    switch (frame.type) {
      case 'hello':
        this.setLists(list(frame.invites), list(frame.outgoing));
        this.friends.value = Object.fromEntries(list(frame.friends).filter((f): f is { id: string; state: unknown } => isObject(f) && typeof f.id === 'string').map((f) => [f.id, friendState(f.state)]));
        return;
      case 'invite':
        // Pushed twice, an invitation is still listed once.
        if (isInvite(frame.invite)) this.invites.value = [...this.without(frame.invite.roomCode), frame.invite];
        this.invitesAt = ++this.rev;
        return;
      case 'invite_gone':
        this.invitesAt = ++this.rev;
        return this.remove(String(frame.roomCode));
      case 'invite_status': {
        const mine = this.outgoing.value;
        if (mine && mine.roomCode === frame.roomCode && STATUSES.includes(String(frame.status))) this.outgoing.value = { ...mine, status: frame.status as Outgoing['status'] };
        return;
      }
      case 'friend':
        if (typeof frame.id !== 'string') return;
        this.friendAt.set(frame.id, ++this.rev);
        this.friends.value = { ...this.friends.value, [frame.id]: friendState(frame.state) };
        return;
      default:
        return;
    }
  }

  private without(roomCode: string): Challenge[] {
    return this.invites.value.filter((i) => i.roomCode !== roomCode);
  }

  /** The two lists as the server has them now (a hello, or a poll). */
  private setLists(invites: unknown[], outgoing: unknown[] | undefined): void {
    this.invites.value = invites.filter(isInvite);
    if (outgoing === undefined) return; // an older server does not send this list
    const mine = this.outgoing.value;
    const listed = outgoing.find((o): o is OutgoingChallenge => isObject(o) && typeof o.roomCode === 'string') ?? null;
    if (listed) {
      this.outgoing.value = mine && mine.roomCode === listed.roomCode && mine.away ? { ...listed, away: true } : listed;
    } else if (mine && mine.roomCode === this.sentHere) {
      // The server no longer lists the challenge this device is still waiting on: it has run out.
      const now = this.deps.now ? this.deps.now() : Date.now();
      this.outgoing.value = { ...mine, expiresAt: Math.min(mine.expiresAt, now) };
    } else this.outgoing.value = null;
  }

  remove(roomCode: string): void {
    if (this.invites.value.some((i) => i.roomCode === roomCode)) this.invites.value = this.without(roomCode);
  }

  setOutgoing(next: Outgoing | null): void {
    this.sentHere = next ? next.roomCode : null;
    this.outgoing.value = next;
  }

  mark(): number {
    return this.rev;
  }

  sync(lists: Loaded, since: number): void {
    if (this.status.value === 'off') return;
    if (lists.challenges && this.invitesAt <= since) this.setLists(list(lists.challenges.challenges), lists.challenges.outgoing);
    if (lists.friends) this.setFriends(list(lists.friends.friends), since);
  }

  /** Every friend's state as a list load has it. A friend whose own event is newer than `since` keeps that. */
  private setFriends(friends: unknown[], since = Infinity): void {
    const now = this.friends.value;
    const next = Object.fromEntries(friends.filter(isObject).map((f) => [String(f.id), friendState(f.state)]));
    for (const [id, at] of this.friendAt) if (at > since && id in now) next[id] = now[id] ?? null;
    this.friends.value = next;
  }

  watch(need: Need): () => void {
    this.needs.push(need);
    this.client.start(); // a credential made since boot (the Friends screen registers the device) opens the socket now
    this.schedule();
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      this.needs.splice(this.needs.indexOf(need), 1);
      this.schedule();
    };
  }

  private wanted(): boolean {
    return this.needs.length > 0 && this.foreground.value && DOWN.includes(this.status.value) && this.deps.hasCreds();
  }

  /** Starts or stops the fallback polling to match what is true right now. */
  private schedule(): void {
    if (!this.wanted()) {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
      this.step = 0;
    } else if (this.timer === null && !this.polling) {
      this.timer = setTimeout(() => void this.poll(), POLL_MS[this.step] as number);
    }
  }

  private async poll(): Promise<void> {
    this.timer = null;
    this.polling = true;
    const wantFriends = this.needs.includes('friends');
    const [challenges, friends] = await Promise.allSettled([this.deps.challenges(), wantFriends ? this.deps.friends() : Promise.resolve(null)]);
    if (challenges.status === 'fulfilled' && challenges.value) this.setLists(list(challenges.value.challenges), challenges.value.outgoing);
    if (friends.status === 'fulfilled' && friends.value) this.setFriends(list(friends.value.friends));
    this.polling = false;
    this.step = Math.min(this.step + 1, POLL_MS.length - 1);
    this.schedule(); // when polling is no longer wanted this also puts the step back to the start
  }

  dispose(): void {
    this.offs.forEach((off) => off());
    this.needs.length = 0;
    this.schedule();
    this.client.stop();
  }
}

export const createInbox = (deps: InboxDeps): Inbox => new LiveInbox(deps);

/** The real socket, list routes and app lifecycle. */
export function realInboxDeps(): InboxDeps {
  const live = realLiveDeps();
  return {
    connect: (handlers) => createLiveClient(live, handlers),
    hasCreds: live.hasCreds,
    challenges: () => routes.challenges(),
    friends: () => routes.friendsList(),
    onPause: (fn) => onAppPause(fn),
    onResume: (fn) => onAppResume(fn),
  };
}
