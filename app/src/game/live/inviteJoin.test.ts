// Join: the game is parked first, then the invitation is accepted, then the room is opened. A park that
// fails means no accept; an accept that fails means the game is put back at once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import { h2hState, idleState } from '../h2h/session';
import { flowBench, playTheMatch, refusal, type FlowBench } from './flowKit';
import { invite } from './inboxKit';
import { openTab, parkedOn, runningGame, see } from './parkedKit';

const SOLO = generate(6, 77);
const OTHER = generate(5, 5);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => {
  h2hState.value = idleState();
  vi.useRealTimers();
});

const solo = (): FlowBench => flowBench(runningGame(SOLO, tick));
/** The sheet for Zippy's challenge is open and the player taps Join. */
async function join(b: FlowBench): Promise<void> {
  b.inbox.invites.value = [invite('ABC234')];
  await b.flow.join(invite('ABC234'));
}

describe('Join', () => {
  it('parks first, then accepts, then opens the room as the guest with auto', async () => {
    const b = solo();
    await join(b);
    expect(b.log).toEqual(['park', 'accept ABC234']);
    expect(parkedOn(b.disk).roomCode).toBe('ABC234');
    expect(b.room().url).toContain('/h2h/rooms/ABC234/ws');
    expect(b.room().options).toEqual({ auto: true });
    expect(h2hState.value).toMatchObject({ phase: 'waiting', challenge: 'guest', challenged: 'Zippy' });
    expect(b.tab.nav.current.value).toBe('h2h');
    expect(b.inbox.invites.value).toEqual([]);
    expect(b.flow.sheet.value).toBeNull();
    expect(b.said).toEqual([]);
  });

  it('after the match the game is back exactly as it was, behind the Welcome back cover', async () => {
    const b = solo();
    const before = see(b.tab);
    await join(b);
    playTheMatch(b.room(), 2);
    b.session.leave(true);
    b.tab.nav.reset('home'); // what the result's Leave button does
    await b.flow.settled();
    expect(b.log).toEqual(['park', 'accept ABC234', 'restore']);
    expect(b.disk.parked).toBeNull();
    expect(b.tab.store.held.value).toBe(true);
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
  });

  it('from a screen with no board only the screen stack is parked and put back', async () => {
    const b = flowBench();
    b.tab.nav.push('stats');
    await join(b);
    expect(parkedOn(b.disk).play).toBeNull();
    b.session.leave(true);
    await b.flow.settled();
    expect(b.tab.nav.stack.value).toEqual(['home', 'stats']);
    expect(b.tab.store.held.value).toBe(false);
  });
});

describe('a park that fails: no accept, and the game untouched', () => {
  it('the snapshot could not be stored', async () => {
    const b = solo();
    const before = see(b.tab);
    b.disk.faults.writeFalse = true;
    await join(b);
    expect(b.log).toEqual(['park']);
    expect(b.said).toEqual(['Could not save your game, so the challenge was not joined']);
    expect(b.rooms).toHaveLength(0);
    expect(b.tab.store.held.value).toBe(false);
    expect(see(b.tab)).toEqual(before);
    expect(b.flow.sheet.value).toBeNull(); // not offered again by itself; it stays in the Friends list
    expect(b.inbox.invites.value).toHaveLength(1);
    tick(1000);
    expect(b.tab.store.elapsedMs.value).toBe(before.elapsedMs + 1000);
  });

  it('another tab is in a match', async () => {
    const first = runningGame(SOLO, tick, { tabId: 'tab-a' });
    expect((await first.tab.parking.park({ roomCode: 'ZZZ999' })).ok).toBe(true);
    const text = first.disk.parked;
    const second = openTab(first.disk, { tabId: 'tab-b' });
    second.store.startPlay({ mode: 'campaign', puzzle: OTHER, level: 3 });
    const b = flowBench({ disk: first.disk, tab: second });
    const before = see(b.tab);
    await join(b);
    expect(b.log).toEqual(['park']);
    expect(b.said).toEqual(['You are in a match in another tab']);
    expect(b.disk.parked).toBe(text);
    expect(see(b.tab)).toEqual(before);
    expect(b.tab.store.held.value).toBe(false);
  });

  it('occupied: the older parked game is restored first, then parked again for this room', async () => {
    const old = runningGame(SOLO, tick, { tabId: 'tab-a' });
    const before = see(old.tab);
    expect((await old.tab.parking.park({ roomCode: 'ZZZ999' })).ok).toBe(true);
    old.tab.store.dispose();
    old.tab.parking.dispose(); // that page is gone; its game was never put back
    const b = flowBench({ disk: old.disk, tab: openTab(old.disk, { tabId: 'tab-b' }) });
    await join(b);
    expect(b.log).toEqual(['park', 'restore', 'park', 'accept ABC234']);
    expect(parkedOn(b.disk)).toMatchObject({ roomCode: 'ABC234', level: 12 });
    b.session.leave(true);
    await b.flow.settled();
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
  });
});

describe('a board that was just won', () => {
  it('while its results are on screen the sheet waits; nothing is sent', () => {
    const b = solo();
    b.tab.store.patchPlay((p) => ({ ...p, done: true }));
    b.inbox.invites.value = [invite('ABC234')];
    expect(b.flow.sheet.value).toBeNull();
    expect(b.log).toEqual([]);
    b.tab.nav.reset('home'); // the results were closed
    expect(b.flow.sheet.value?.roomCode).toBe('ABC234');
  });

  it('once the results are closed, Join goes ahead without parking a board', async () => {
    const b = solo();
    b.tab.store.patchPlay((p) => ({ ...p, done: true }));
    b.tab.nav.reset('home');
    await join(b);
    expect(b.log).toEqual(['park', 'accept ABC234']);
    expect(b.disk.parked).toBeNull();
    expect(h2hState.value.challenge).toBe('guest');
    b.session.leave(true);
    await b.flow.settled();
    expect(b.log.at(-1)).toBe('restore');
    expect(b.said).toEqual([]);
  });
});

describe('an accept that fails: restore at once', () => {
  async function refused(error: unknown): Promise<{ b: FlowBench; before: ReturnType<typeof see> }> {
    const b = solo();
    const before = see(b.tab);
    b.fails.accept = error;
    await join(b);
    expect(b.log).toEqual(['park', 'accept ABC234', 'restore']);
    expect(b.disk.parked).toBeNull();
    expect(b.rooms).toHaveLength(0);
    expect(b.tab.nav.stack.value).toEqual(before.nav);
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
    return { b, before };
  }

  it('410: "That challenge ran out"', async () => {
    const { b } = await refused(refusal(410, 'expired'));
    expect(b.said).toEqual(['That challenge ran out']);
    expect(b.inbox.invites.value).toEqual([]);
  });

  it('409 canceled: the challenger called it off', async () => {
    const { b } = await refused(refusal(409, 'canceled'));
    expect(b.said).toEqual(['Zippy called off the challenge']);
    expect(b.inbox.invites.value).toEqual([]);
  });

  it('409 with any other state, and 404: it ran out', async () => {
    expect((await refused(refusal(409, 'declined'))).b.said).toEqual(['That challenge ran out']);
    expect((await refused(refusal(404))).b.said).toEqual(['That challenge ran out']);
  });

  it('no network: the game is put back and the invitation is kept for another try', async () => {
    const { b } = await refused({ code: 'network', status: 0 });
    expect(b.said).toEqual(['Dragons need internet for that.']);
    expect(b.inbox.invites.value).toHaveLength(1);
  });
});

describe('taps that come twice', () => {
  it('a second Join while the first is at work does nothing more', async () => {
    const b = solo();
    b.inbox.invites.value = [invite('ABC234')];
    const first = b.flow.join(invite('ABC234'));
    const second = b.flow.join(invite('ABC234'));
    await Promise.all([first, second]);
    expect(b.log).toEqual(['park', 'accept ABC234']);
    expect(b.rooms).toHaveLength(1);
  });
});
