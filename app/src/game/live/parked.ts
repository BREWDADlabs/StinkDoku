// The parked game (docs/FRIENDS_PROTOCOL.md section 9). Before a player leaves a solo game for a friend match, the
// whole game is written to its own storage key and read back. After the match, however it ends, that snapshot is
// installed back into the store, and only then is the key deleted. It is not "start the level again": the undo and
// redo stacks, the hint on screen, the loss count and the pause flag all come back.
//
// The match wiring uses two calls:
//   park()     before an invitation is accepted or a challenge is sent. Anything but { ok: true } means do not join.
//   restore()  from the one exit hook, for every way a match ends. It is safe to call when nothing is parked.
// Boot calls restore() too, before the launch decision, for a match the app was killed in.
import { isNative } from '../../platform/native';
import { recordError as keepError } from '../errors';
import type { Nav } from '../nav';
import type { GameStore } from '../store/types';
import { browserLocks, createOwner, HEARTBEAT_MS, lazyOwner, randomId, tabIdentity, type Claim, type Owner } from './parkedOwner';
import { realSlot, type ParkedSlot } from './parkedSlot';
import { buildSnapshot, canonical, checksumOf, ownerOf, parseSnapshot, type ParkedGame } from './parkedSnapshot';
import { navWithoutBoard, savedMark, superseded } from './parkedStale';

export type { ParkedSlot };

/**
 * Why a park did not happen:
 *   timed      a Daily Race or a match is running. It is never parked and never paused: defer the invitation.
 *   finished   the board was just won. Its win is already saved and its results are on screen.
 *   other-tab  another tab of this browser is in a match and owns the parked game.
 *   occupied   a parked game is already waiting to be restored. Restore it first.
 *   storage    the snapshot could not be written and read back. The game is as it was.
 */
export type ParkRefusal = 'timed' | 'finished' | 'other-tab' | 'occupied' | 'storage';
export type ParkResult = { ok: true; id: string } | { ok: false; reason: ParkRefusal };

/** The steps of a restore, in order. A crash after any of them is repaired by running restore again. */
export type RestoreStep = 'adopt' | 'verify' | 'flush' | 'nav' | 'delete';
export const RESTORE_STEPS: readonly RestoreStep[] = ['adopt', 'verify', 'flush', 'nav', 'delete'];

/**
 *   none        nothing is parked.
 *   restored    the game is back, behind the "Welcome back" cover, and the parked key is deleted.
 *   superseded  the normal save (or the live board) holds newer progress on the same board than the parked game
 *               (parkedStale.ts). The board is not adopted; the parked text is moved to the -stale key, the slot is
 *               cleared, and only the screen stack is put back, as far as it is still good.
 *   timed       a Daily Race is running. Nothing was touched and the game stays parked; restore again when it is over.
 *   other-tab   the parked game belongs to another open tab. Nothing was touched.
 *   failed      the key is kept (the error is in the error list) and the next launch tries again.
 */
export type RestoreResult = { status: 'none' | 'timed' | 'other-tab' | 'failed' } | { status: 'restored' | 'superseded'; id: string };

export interface ParkingDeps {
  store: GameStore;
  nav: Nav;
  slot?: ParkedSlot;
  owner?: Owner;
  now?: () => number;
  recordError?: (error: unknown, source: string) => void;
  /** Called after each restore step (tests inject a crash here). */
  afterStep?: (step: RestoreStep) => void;
}

export interface Parking {
  park(o?: { roomCode?: string | null }): Promise<ParkResult>;
  restore(): Promise<RestoreResult>;
  /** Writes the room code into the snapshot once it is known (the challenger parks before the room exists). */
  setRoom(roomCode: string): Promise<boolean>;
  /** Stops the heartbeat and gives up the slot's ownership (the tab is going away). The parked key is not touched. */
  dispose(): void;
}

interface Ctx extends Required<Omit<ParkingDeps, 'afterStep'>> {
  afterStep: (step: RestoreStep) => void;
  /** This tab's hold on the slot while its own game is parked. */
  claim: Claim | null;
  parkedId: string | null;
  beat: ReturnType<typeof setInterval> | null;
  /** Runs jobs one at a time: a park, a restore and a heartbeat never interleave. */
  inTurn<T>(job: () => Promise<T>): Promise<T>;
}

/** Rewrites the snapshot in the slot with changed envelope fields, only while it is still this tab's snapshot. */
async function patchStored(c: Ctx, change: Partial<Pick<ParkedGame, 'heartbeatAt' | 'roomCode'>>): Promise<boolean> {
  try {
    const text = await c.slot.read();
    const read = text === null ? null : parseSnapshot(text);
    if (!read?.ok || read.snapshot.id !== c.parkedId) return false;
    return await c.slot.write(JSON.stringify({ ...read.snapshot, ...change }));
  } catch {
    return false;
  }
}

function own(c: Ctx, claim: Claim, id: string): void {
  c.claim = claim;
  c.parkedId = id;
  if (claim.heartbeat) c.beat = setInterval(() => void c.inTurn(() => patchStored(c, { heartbeatAt: c.now() })), HEARTBEAT_MS);
}

function disown(c: Ctx): void {
  if (c.beat !== null) clearInterval(c.beat);
  c.beat = null;
  c.claim?.release();
  c.claim = null;
  c.parkedId = null;
}

/** Writes the snapshot, reads it back from the device and compares. Throws when any of that fails. */
async function writeVerified(c: Ctx, snapshot: ParkedGame): Promise<void> {
  if (!(await c.slot.write(JSON.stringify(snapshot)))) throw new Error('the parked game could not be written');
  const back = await c.slot.read();
  const read = back === null ? null : parseSnapshot(back);
  if (!read?.ok) throw new Error(`the parked game did not read back: ${read ? read.why : 'nothing was stored'}`);
  if (canonical(read.snapshot) !== canonical(snapshot)) throw new Error('the parked game read back different from what was written');
}

/** The slot must be empty before a park. A readable game is never overwritten; unreadable text is moved aside. */
async function slotFree(c: Ctx, existing: string | null): Promise<'free' | ParkRefusal> {
  if (existing === null) return 'free';
  if (parseSnapshot(existing).ok) return 'occupied';
  return (await c.slot.setAside(existing)) ? 'free' : 'storage';
}

async function park(c: Ctx, roomCode: string | null): Promise<ParkResult> {
  const block = c.store.parkBlock();
  if (block) return { ok: false, reason: block }; // before anything else: a race or a match is not touched at all
  if (c.claim) return { ok: false, reason: 'occupied' };
  let claim: Claim | null = null;
  try {
    const existing = await c.slot.read();
    claim = await c.owner.claim(existing === null ? null : ownerOf(existing), c.now());
    if (!claim) return { ok: false, reason: 'other-tab' };
    const free = await slotFree(c, existing);
    if (free !== 'free') {
      claim.release();
      return { ok: false, reason: free };
    }
  } catch (error) {
    claim?.release();
    c.recordError(error, 'park');
    return { ok: false, reason: 'storage' };
  }
  const wasHeld = c.store.held.peek();
  try {
    const game = c.store.capture(); // flushes the normal save, so the mark below is of the entry as the park left it
    const meta = { id: randomId(), createdAt: c.now(), roomCode, tabId: c.owner.tabId, nav: c.nav.stack.peek() ?? ['home'], saveMark: savedMark(c.store.save.peek(), game) };
    const snapshot = buildSnapshot(game, meta);
    await writeVerified(c, snapshot);
    own(c, claim, snapshot.id);
    return { ok: true, id: snapshot.id };
  } catch (error) {
    // Park failed: nothing half-written stays behind, and the game goes on exactly as it was.
    await c.slot.remove().catch(() => false);
    claim.release();
    c.store.hold(wasHeld);
    c.recordError(error, 'park');
    return { ok: false, reason: 'storage' };
  }
}

/** True when the live store holds exactly the game of the snapshot. */
function matches(store: GameStore, snapshot: ParkedGame): boolean {
  if (store.mode.peek() !== snapshot.mode || store.paused.peek() !== snapshot.paused) return false;
  if (canonical(store.hint.peek()) !== canonical(snapshot.hint)) return false;
  const live = checksumOf({ mode: snapshot.mode, level: store.level.peek(), date: store.date.peek(), elapsedMs: store.elapsedMs.peek(), play: store.play.peek() });
  return live === snapshot.checksum;
}

/** The five steps. Any throw leaves the parked key in place. */
async function install(c: Ctx, snapshot: ParkedGame): Promise<void> {
  const { store, nav } = c;
  store.adopt(snapshot);
  c.afterStep('adopt');
  if (!matches(store, snapshot)) throw new Error('the restored game does not match the checksum of the parked game');
  c.afterStep('verify');
  store.flush();
  c.afterStep('flush');
  nav.stack.value = [...snapshot.nav];
  store.go(nav.current.peek());
  c.afterStep('nav');
  if (!(await c.slot.remove())) throw new Error('the parked key could not be deleted after the restore');
  c.afterStep('delete');
}

/** The parked game is the older one: it is kept under the -stale key and only the screen stack is put back. */
async function retire(c: Ctx, text: string, snapshot: ParkedGame): Promise<void> {
  if (!(await c.slot.setStale(text))) throw new Error('the older parked game could not be moved aside');
  if (c.store.held.peek()) c.store.hold(false); // the board that stays is the player's own, not one behind the cover
  c.nav.stack.value = navWithoutBoard(c.store, snapshot.nav);
  c.store.go(c.nav.current.peek());
}

async function restore(c: Ctx): Promise<RestoreResult> {
  let claim = c.claim;
  try {
    const text = await c.slot.read();
    if (text === null) {
      disown(c);
      return { status: 'none' };
    }
    if (c.store.race.peek() !== null) return { status: 'timed' }; // a race is never covered or paused; the game stays parked
    claim ??= await c.owner.claim(ownerOf(text), c.now());
    if (!claim) return { status: 'other-tab' };
    const read = parseSnapshot(text);
    if (!read.ok) throw new Error(read.why);
    c.store.flush(); // the live game's last change reaches the normal save before the two are compared
    if (superseded(c.store, read.snapshot)) {
      await retire(c, text, read.snapshot);
      return { status: 'superseded', id: read.snapshot.id };
    }
    await install(c, read.snapshot);
    return { status: 'restored', id: read.snapshot.id };
  } catch (error) {
    c.recordError(error, 'parked');
    return { status: 'failed' };
  } finally {
    if (claim && claim !== c.claim) claim.release();
    if (claim) disown(c);
  }
}

export function createParking(deps: ParkingDeps): Parking {
  let busy: Promise<unknown> = Promise.resolve();
  const c: Ctx = {
    store: deps.store,
    nav: deps.nav,
    slot: deps.slot ?? realSlot,
    owner: deps.owner ?? lazyOwner(() => createOwner({ tabId: tabIdentity(isNative), locks: browserLocks() })),
    now: deps.now ?? ((): number => Date.now()),
    recordError: deps.recordError ?? keepError,
    afterStep: deps.afterStep ?? ((): void => undefined),
    claim: null,
    parkedId: null,
    beat: null,
    inTurn(job) {
      const run = busy.then(job, job);
      busy = run.catch(() => undefined);
      return run;
    },
  };
  return {
    park: (o) => c.inTurn(() => park(c, o?.roomCode ?? null)),
    restore: () => c.inTurn(() => restore(c)),
    setRoom: (roomCode) => c.inTurn(() => patchStored(c, { roomCode })),
    dispose: () => disown(c),
  };
}

let current: Parking | null = null;

/** The app's parking service (set at boot). */
export function parking(): Parking {
  if (!current) throw new Error('The parking service is not set up yet');
  return current;
}

export function setParking(next: Parking | null): void {
  current?.dispose();
  current = next;
}
