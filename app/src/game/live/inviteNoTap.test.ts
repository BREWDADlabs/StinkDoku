// A player who never left for a match never has to tap "Welcome back". The solo game is held while the
// sheet is open, while a Join or a challenge is at work, and it is let go again by itself when that comes to
// nothing. The Welcome back hold stays for a real return from a match.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import { h2hState, idleState } from '../h2h/session';
import { flowBench, playTheMatch, refusal, type FlowBench } from './flowKit';
import { invite } from './inboxKit';
import { runningGame, see, setStack } from './parkedKit';

const SOLO = generate(6, 77);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);
const MOMO = { id: 'f1', nickname: 'Momo', state: null };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => {
  h2hState.value = idleState();
  vi.useRealTimers();
});

const solo = (): FlowBench => flowBench(runningGame(SOLO, tick));
const arrive = (b: FlowBench, code = 'ABC234'): void => void (b.inbox.invites.value = [invite(code)]);
/** The game was set aside for a match and is back, still behind the Welcome back cover. */
async function backFromAMatch(): Promise<FlowBench> {
  const b = solo();
  arrive(b);
  await b.flow.join(invite('ABC234'));
  playTheMatch(b.room(), 2);
  b.session.leave(true);
  await b.flow.settled();
  return b;
}

describe('while the sheet is open', () => {
  it('the hold is the quiet kind: the flow says so, and it ends with Not now', async () => {
    const b = solo();
    const before = see(b.tab);
    expect(b.flow.holding.value).toBe(false);
    arrive(b);
    expect(b.tab.store.held.value).toBe(true);
    expect(b.flow.holding.value).toBe(true);
    tick(3000);
    await b.flow.decline(invite('ABC234'));
    expect(b.flow.holding.value).toBe(false);
    expect(b.tab.store.held.value).toBe(false); // no cover is left to tap
    expect(see(b.tab)).toEqual(before);
    tick(1000);
    expect(b.tab.store.elapsedMs.value).toBe(before.elapsedMs + 1000);
  });

  it('a sheet that closes by itself (the challenge was called off) ends it too', () => {
    const b = solo();
    arrive(b);
    b.inbox.remove('ABC234');
    expect(b.flow.holding.value).toBe(false);
    expect(b.tab.store.held.value).toBe(false);
  });

  it('on a screen with no board nothing is held at all', () => {
    const b = flowBench();
    arrive(b);
    expect(b.tab.store.held.value).toBe(false);
  });
});

describe('an accept that fails: the board is back with no tap', () => {
  async function refused(error: unknown): Promise<FlowBench> {
    const b = solo();
    const before = see(b.tab);
    b.fails.accept = error;
    arrive(b);
    await b.flow.join(invite('ABC234'));
    expect(b.log).toEqual(['park', 'accept ABC234', 'restore']);
    expect(b.disk.parked).toBeNull();
    expect(b.tab.store.held.value).toBe(false);
    expect(b.flow.holding.value).toBe(false);
    expect(see(b.tab)).toEqual(before); // with no hold(false) from the test: nobody had to tap
    tick(1000);
    expect(b.tab.store.elapsedMs.value).toBe(before.elapsedMs + 1000);
    return b;
  }

  it('the challenge ran out, was called off, or the network is gone', async () => {
    expect((await refused(refusal(410, 'expired'))).said).toEqual(['That challenge ran out']);
    expect((await refused(refusal(409, 'canceled'))).said).toEqual(['Zippy called off the challenge']);
    expect((await refused({ code: 'network', status: 0 })).said).toEqual(['Dragons need internet for that.']);
  });

  it('a paused game is still paused, and still needs no Welcome back tap', async () => {
    const b = solo();
    b.tab.store.pause();
    const before = see(b.tab);
    b.fails.accept = refusal(410, 'expired');
    arrive(b);
    await b.flow.join(invite('ABC234'));
    expect(b.tab.store.held.value).toBe(false);
    expect(b.tab.store.paused.value).toBe(true);
    expect(see(b.tab)).toEqual(before);
  });

  it('joined from the Friends list with no sheet open: the same', async () => {
    const b = solo();
    const before = see(b.tab);
    b.fails.accept = refusal(404);
    await b.flow.join(invite('ABC234')); // never in the inbox, so no sheet was open
    expect(b.tab.store.held.value).toBe(false);
    expect(see(b.tab)).toEqual(before);
  });

  it('the hold is quiet for as long as the Join is at work', async () => {
    const b = solo();
    arrive(b);
    const seen: boolean[] = [];
    const accept = b.flow.join(invite('ABC234'));
    seen.push(b.flow.holding.value && b.tab.store.held.value);
    await accept;
    expect(seen).toEqual([true]);
    expect(b.flow.holding.value).toBe(false); // on the match screens now; what comes back after is a real return
  });
});

describe('a challenge that cannot be sent: the board is back with no tap', () => {
  it('the paused level behind Friends is exactly as it was, and not held', async () => {
    const b = flowBench(runningGame(SOLO, tick));
    b.tab.store.pause();
    setStack(b.tab.nav, ['home', 'friends']);
    const before = see(b.tab);
    b.fails.challenge = { code: 'challenges_off', status: 403 };
    expect(await b.flow.challenge(MOMO)).toBe(false);
    expect(b.log).toEqual(['park', 'challenge f1', 'restore']);
    expect(b.tab.store.held.value).toBe(false);
    expect(b.flow.holding.value).toBe(false);
    expect(see(b.tab)).toEqual(before);
  });
});

describe('the real Welcome back hold is kept', () => {
  it('after a match the game waits behind it', async () => {
    const b = await backFromAMatch();
    expect(b.tab.store.held.value).toBe(true);
    expect(b.flow.holding.value).toBe(false);
  });

  it('a new sheet over it is quiet while it is open, and Not now leaves the Welcome back hold in place', async () => {
    const b = await backFromAMatch();
    arrive(b, 'DEF567');
    expect(b.flow.sheet.value?.roomCode).toBe('DEF567');
    expect(b.flow.holding.value).toBe(true);
    await b.flow.decline(invite('DEF567'));
    expect(b.flow.holding.value).toBe(false);
    expect(b.tab.store.held.value).toBe(true);
  });

  it('a failed accept over it leaves it in place too: that tap is still owed', async () => {
    const b = await backFromAMatch();
    b.fails.accept = refusal(410, 'expired');
    arrive(b, 'DEF567');
    await b.flow.join(invite('DEF567'));
    expect(b.tab.store.held.value).toBe(true);
    expect(b.flow.holding.value).toBe(false);
  });

  it('a room that is gone after a good accept is a return from the waiting screen: Welcome back', async () => {
    const b = solo();
    arrive(b);
    await b.flow.join(invite('ABC234'));
    b.session.leave(true);
    await b.flow.settled();
    expect(b.tab.store.held.value).toBe(true);
    expect(b.flow.holding.value).toBe(false);
  });
});
