// Parking a game before a friend match and putting it back after it. The two halves that the
// pop-up, the challenger's side and the match session all share:
//   parkFirst()  before an invitation is accepted or a challenge is sent. Anything but ok means: do not go on.
//   putBack()    from the one exit hook, and at once when anything fails after a park. Handles every answer of
//                restore().
import { effect } from '@preact/signals';
import { t } from '../../brand/strings';
import type { ChallengeAccepted } from '../../platform/apiTypes';
import { h2hState, type H2hSession } from '../h2h/session';
import type { Nav } from '../nav';
import type { GameStore } from '../store/types';
import type { Inbox } from './inbox';
import type { Parking, ParkRefusal, RestoreResult } from './parked';

/** The invitation routes (platform/apiRoutes.ts in the app). */
export interface FlowApi {
  accept(roomCode: string): Promise<ChallengeAccepted>;
  decline(roomCode: string): Promise<unknown>;
  defer(roomCode: string): Promise<unknown>;
  shown(roomCode: string): Promise<unknown>;
  cancel(roomCode: string): Promise<unknown>;
  challenge(friendId: string, n: number): Promise<{ roomCode: string }>;
}

export interface FlowDeps {
  store: GameStore;
  nav: Nav;
  inbox: Inbox;
  parking(): Parking;
  session(): H2hSession;
  api: FlowApi;
  say(message: string): void;
  now?(): number;
}

/**
 * What the player is in the middle of, as far as a friend's challenge is concerned:
 *   timed  a Daily Race (until its result is closed), or a match in its countdown or in play. Never interrupted.
 *   wait   nothing timed, but not a moment for a pop-up: a match lobby or result, or the results of a board just won.
 *   free   anything else: a pausable solo game or a screen that is not a board.
 */
export type Situation = 'timed' | 'wait' | 'free';

export function situation(store: GameStore, nav: Nav): Situation {
  const phase = h2hState.value.phase;
  if (store.race.value !== null || phase === 'countdown' || phase === 'playing') return 'timed';
  if (phase !== 'idle') return 'wait';
  const play = store.play.value;
  if (nav.current.value === 'play' && play !== null && (play.done || store.win.value !== null)) return 'wait';
  return 'free';
}

export type ParkOutcome = { ok: true; parked: boolean } | { ok: false; reason: ParkRefusal };

/**
 * Parks the game for a match. Two refusals of park() are settled here:
 *   occupied           an older parked game is waiting: it is put back first, and then parked again for this match.
 *   timed or finished  when nothing timed is really going on and no results are on screen, the board in the store
 *                      is only what a finished race, match or level left behind. There is nothing to set aside, so
 *                      the match goes ahead with nothing parked (and Home follows it).
 */
export async function parkFirst(d: FlowDeps, roomCode: string | null): Promise<ParkOutcome> {
  let result = await d.parking().park({ roomCode });
  if (!result.ok && result.reason === 'occupied') {
    const back = await d.parking().restore();
    if (back.status === 'other-tab') return { ok: false, reason: 'other-tab' };
    if (back.status === 'failed' || back.status === 'timed') return { ok: false, reason: 'storage' };
    result = await d.parking().park({ roomCode });
  }
  if (result.ok) return { ok: true, parked: true };
  if ((result.reason === 'timed' || result.reason === 'finished') && situation(d.store, d.nav) === 'free') return { ok: true, parked: false };
  return { ok: false, reason: result.reason };
}

/** The words for a park that was refused. */
export function parkProblem(reason: ParkRefusal): string {
  if (reason === 'other-tab') return t('park.otherTab');
  if (reason === 'timed') return t('invite.busy');
  if (reason === 'finished') return t('invite.finishFirst');
  return t('park.failed');
}

/**
 * Puts the parked game back and deals with the answer:
 *   restored    the game is back behind the "Welcome back" hold, on its own screens.
 *   superseded  the newer progress stays; restore() already put the screens where the parked stack says.
 *   timed       a Daily Race is running: the game stays parked, and `later` is called once when the race is over.
 *   failed      the key is kept for the next launch (the error is in the in-memory error list), and the player is told.
 *   none, other-tab  nothing to do.
 */
export async function putBack(d: FlowDeps, later: () => void): Promise<RestoreResult['status']> {
  const { status } = await d.parking().restore();
  if (status === 'failed') d.say(t('park.keptSafe'));
  if (status === 'timed') {
    let done = false;
    let stop: (() => void) | null = null;
    stop = effect(() => {
      if (done || d.store.race.value !== null) return;
      done = true;
      stop?.();
      later();
    });
    if (done) stop();
  }
  return status;
}
