// A friend's challenge, from the pop-up to the room (docs/FRIENDS_PROTOCOL.md sections 7.8 and 8).
//
// When the sheet may open (see `situation`):
//   free   a pausable solo game or any screen that is not a board: the sheet opens and the solo clock is held while
//          it is open. "Not now" declines and leaves the game exactly as it was, pause state included.
//   timed  a Daily Race, or a match in its countdown or in play: no sheet. `defer` is sent once, the invitation
//          stays in the inbox, and the sheet opens when that game is over if the invitation is still open.
//   wait   a lobby, a match result, or the results of a board just won: nothing is shown and nothing is sent until
//          the player has moved on.
// Nothing is shown or sent while the app is in the background.
//
// Join: park first. A park that fails means no accept. Then accept; if that fails the game is put back at once.
// Then the room is opened with `auto`. Challenging a friend from Friends does the same with the challenger's board.
//
// Two kinds of hold. While the sheet is open, and while a Join or a challenge is at work, the solo game is
// held only so its clock stops: `holding` is true, the board shows a plain "Paused" cover, and when it all comes to
// nothing (Not now, the challenge called off, a park, accept or challenge that failed) the game is let go again by
// itself, because the player never left it. The "Welcome back, tap to carry on" hold is for a game that really
// returns from the match screens; a game that was already waiting behind that cover keeps it.
import { effect, signal, type Signal } from '@preact/signals';
import { t } from '../../brand/strings';
import type { Challenge } from '../../platform/apiTypes';
import { h2hState, type ExitInfo } from '../h2h/session';
import type { FriendState } from './inbox';
import { parkFirst, parkProblem, putBack, situation, type FlowApi, type FlowDeps } from './matchExit';
import type { RestoreResult } from './parked';

export type { FlowApi, FlowDeps };
/** The server keeps an invitation open for 9 minutes (INVITE_TTL_MS). The challenge answer does not say so. */
const INVITE_TTL_MS = 540_000;

export interface InviteFlow {
  /** The invitation whose sheet is on screen, or null. */
  sheet: Signal<Challenge | null>;
  /** True while the game is held only because a challenge is being answered or sent: the cover says Paused. */
  holding: Signal<boolean>;
  join(invite: Challenge): Promise<void>;
  /** "Not now", or the sheet closed any other way. */
  decline(invite: Challenge): Promise<void>;
  /** The sheet is really on screen: tells the challenger, once per invitation. */
  shown(roomCode: string): void;
  /** Challenges a friend from the Friends screen. True when the waiting screen was opened. */
  challenge(friend: { id: string; nickname: string; state?: FriendState }): Promise<boolean>;
  /** The one exit hook of the match session. */
  onExit(exit: ExitInfo): Promise<void>;
  /** Resolves when every exit that was under way has finished. */
  settled(): Promise<void>;
  dispose(): void;
}

type ErrorLike = { status?: number; code?: string; body?: { state?: string } | null } | null | undefined;
const quiet = (request: Promise<unknown>): void => void request.catch(() => undefined);

class Flow implements InviteFlow {
  readonly sheet = signal<Challenge | null>(null);
  readonly holding = signal(false);
  /** More than 0 while a join, a challenge or an exit is under way: no sheet opens in the middle of one. */
  private readonly busy = signal(0);
  private readonly told = { shown: new Set<string>(), deferred: new Set<string>() };
  /** Invitations this device has answered or could not join: they are not offered again by themselves. */
  private readonly done = new Set<string>();
  private heldBefore = false;
  private exits: Promise<unknown> = Promise.resolve();
  private readonly stop: () => void;

  constructor(private readonly d: FlowDeps) {
    this.stop = effect(() => this.decide());
  }

  private now(): number {
    return this.d.now ? this.d.now() : Date.now();
  }

  /** Runs whenever the inbox, the game or the app's visibility changes. */
  private decide(): void {
    const { inbox, store, nav } = this.d;
    const now = this.now();
    const open = inbox.invites.value.filter((i) => !this.done.has(i.roomCode) && (i.expiresAt ?? Infinity) > now);
    const where = situation(store, nav);
    if (!inbox.foreground.value || this.busy.value > 0) return;
    const current = this.sheet.peek();
    if (current && !open.some((i) => i.roomCode === current.roomCode)) this.close(true); // called off, or answered elsewhere
    if (where === 'timed') {
      for (const invite of open) {
        if (this.told.deferred.has(invite.roomCode)) continue;
        this.told.deferred.add(invite.roomCode);
        quiet(this.d.api.defer(invite.roomCode));
      }
      return;
    }
    const next = open[0];
    if (where === 'free' && next && this.sheet.peek() === null) this.open(next);
  }

  private open(invite: Challenge): void {
    const { store } = this.d;
    const play = store.play.peek();
    const mode = store.mode.peek();
    this.heldBefore = store.held.peek();
    this.holding.value = true;
    // The solo clock stops while the sheet is open. The hold is not `paused`, which keeps its own value.
    if (play && !play.done && store.win.peek() === null && (mode === 'campaign' || mode === 'daily')) store.hold(true);
    this.sheet.value = invite;
  }

  /** Takes the sheet away. With `release` the game goes on as it was before the sheet opened. */
  private close(release: boolean): void {
    this.sheet.value = null;
    if (release) this.letGo();
    this.holding.value = false;
  }

  /** Ends a hold that this flow put on. A game that was already behind the Welcome back cover stays there. */
  private letGo(): void {
    if (!this.heldBefore && this.d.store.held.peek()) this.d.store.hold(false);
  }

  /** A Join or a challenge starts. With no sheet open (the Friends list), this is where the hold is first looked at. */
  private begin(): void {
    if (this.sheet.peek() === null) this.heldBefore = this.d.store.held.peek();
    this.holding.value = true;
  }

  shown(roomCode: string): void {
    if (this.told.shown.has(roomCode)) return;
    this.told.shown.add(roomCode);
    quiet(this.d.api.shown(roomCode));
  }

  async decline(invite: Challenge): Promise<void> {
    this.done.add(invite.roomCode);
    this.close(true);
    quiet(this.d.api.decline(invite.roomCode));
    this.d.inbox.remove(invite.roomCode);
  }

  private async working<T>(job: () => Promise<T>): Promise<T> {
    this.busy.value += 1;
    try {
      return await job();
    } finally {
      this.busy.value -= 1;
    }
  }

  /** A Join or a challenge: quiet from its first step to its last, whatever comes of it. */
  private async attempt<T>(job: () => Promise<T>): Promise<T> {
    this.begin();
    try {
      return await this.working(job);
    } finally {
      this.holding.value = false;
    }
  }

  /** A match or lobby that is still open is left first, and its own exit finishes before anything new starts. */
  private async leaveOpenSession(): Promise<void> {
    if (h2hState.peek().phase !== 'idle') this.d.session().leave(true);
    await this.settled();
  }

  join(invite: Challenge): Promise<void> {
    if (this.busy.peek() > 0) return Promise.resolve(); // a second tap while the first is still at work
    return this.attempt(async () => {
      const { d } = this;
      const code = invite.roomCode;
      this.sheet.value = null; // the hold stays on: the park takes it over
      if (situation(d.store, d.nav) === 'timed') return this.close(true); // it is deferred instead, and offered after
      this.done.add(code); // whatever happens next, this sheet does not come back by itself
      await this.leaveOpenSession();
      const parked = await parkFirst(d, code);
      if (!parked.ok) {
        // Results still on screen: the invitation is offered again when they are closed. Anything else: the game
        // could not be set aside, so the invitation is left in the Friends list.
        if (parked.reason === 'finished' || parked.reason === 'timed') this.done.delete(code);
        d.say(parkProblem(parked.reason));
        return this.close(true);
      }
      const from = d.nav.current.value; // where the player is after the park: if they have left by the time the answer comes, they stay gone
      try {
        await d.api.accept(code);
      } catch (error) {
        if (this.acceptProblem(error as ErrorLike, invite.fromNickname)) d.inbox.remove(code);
        return this.backNow();
      }
      d.inbox.remove(code);
      if (await d.session().challenge(code, invite.fromNickname, 'guest')) await this.arrive(from);
      else await this.backNow();
    });
  }

  /** Says why the accept did not work. True when the invitation is gone for good. */
  private acceptProblem(error: ErrorLike, name: string): boolean {
    const status = error?.status ?? 0;
    if (status === 409 && error?.body?.state === 'canceled') this.d.say(t('invite.calledOff', { name }));
    else if (status === 404 || status === 409 || status === 410) this.d.say(t('invite.ranOut'));
    else this.d.say(t('invite.noInternet'));
    return status === 404 || status === 409 || status === 410;
  }

  challenge(friend: { id: string; nickname: string; state?: FriendState }): Promise<boolean> {
    if (this.busy.peek() > 0) return Promise.resolve(false);
    return this.attempt(async () => {
      const { d } = this;
      if (situation(d.store, d.nav) === 'timed') return d.say(t('invite.busy')), false;
      await this.leaveOpenSession();
      const parked = await parkFirst(d, null);
      if (!parked.ok) return d.say(parkProblem(parked.reason)), false;
      const from = d.nav.current.value;
      let roomCode: string;
      try {
        roomCode = (await d.api.challenge(friend.id, 9)).roomCode;
      } catch (error) {
        d.say(this.challengeProblem(error as ErrorLike, friend.nickname));
        await this.backNow();
        return false;
      }
      if (parked.parked) void d.parking().setRoom(roomCode);
      const now = this.now();
      // Only what this device knows: when it sent the challenge and whether the list showed the friend. The answer
      // of the challenge route says nothing about delivery, and nothing is made up here.
      d.inbox.setOutgoing({ roomCode, n: 9, toId: friend.id, toNickname: friend.nickname, createdAt: now, expiresAt: now + INVITE_TTL_MS, status: 'sent', away: (friend.state ?? null) === null });
      d.inbox.remove(roomCode); // a crossing invitation: the server accepted the friend's own challenge for me
      if (!(await d.session().challenge(roomCode, friend.nickname, 'host'))) {
        d.inbox.setOutgoing(null);
        quiet(d.api.cancel(roomCode));
        await this.backNow();
        return false;
      }
      return this.arrive(from, true);
    });
  }

  /**
   * The match screen opens only if the player is still where they were when the network answered. One who has left
   * (Back, the edge swipe, Home) is not pulled back: the room is left, which puts the parked game back through the exit.
   */
  private async arrive(from: string, host = false): Promise<boolean> {
    const { d } = this;
    if (d.nav.current.value === from) {
      d.nav.push('h2h');
      return true;
    }
    d.session().leave(true);
    await this.settled();
    if (host) d.inbox.setOutgoing(null);
    return false;
  }

  private challengeProblem(error: ErrorLike, name: string): string {
    if (error?.code === 'friends_resting') return t('invite.resting');
    if (error?.code === 'challenges_off') return t('invite.challengesOff', { name });
    if (error?.code === 'not_friends') return t('invite.ranOut');
    return t('invite.noInternet');
  }

  /** Puts the parked game back. */
  private restoreNow(): Promise<RestoreResult['status']> {
    return this.track(putBack(this.d, () => void this.restoreNow()));
  }

  /**
   * Something failed after the park and before any match screen: the game goes back at once, and with no cover to
   * tap, because the player never left it. A restore that failed keeps its hold (the board is not known to be whole).
   */
  private async backNow(): Promise<void> {
    const status = await this.restoreNow();
    if (status === 'restored' || status === 'none' || status === 'superseded') this.letGo();
  }

  private track<T>(job: Promise<T>): Promise<T> {
    this.exits = Promise.allSettled([this.exits, job]);
    return job;
  }

  onExit(exit: ExitInfo): Promise<void> {
    const { d } = this;
    if (exit.challenge === 'host' && exit.roomCode) {
      // Leaving before the match calls the challenge off (the room ends its lobby). After a match there is nothing to cancel.
      if (!exit.started) quiet(d.api.cancel(exit.roomCode));
      if (d.inbox.outgoing.peek()?.roomCode === exit.roomCode) d.inbox.setOutgoing(null);
    }
    return this.track(this.working(() => putBack(d, () => void this.restoreNow()))).then(() => undefined);
  }

  async settled(): Promise<void> {
    let seen: Promise<unknown>;
    do {
      seen = this.exits;
      await seen;
    } while (seen !== this.exits);
  }

  dispose(): void {
    this.stop();
  }
}

export const createInviteFlow = (deps: FlowDeps): InviteFlow => new Flow(deps);
