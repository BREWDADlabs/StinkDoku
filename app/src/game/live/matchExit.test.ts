// The one exit hook: whatever ended the match, the parked game is put back, and each answer of restore()
// is handled.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { h2hState, idleState } from '../h2h/session';
import type { RaceInfo } from '../store/types';
import { flowBench, playTheMatch, type FlowBench } from './flowKit';
import { invite, outgoing } from './inboxKit';
import { runningGame, see } from './parkedKit';

const SOLO = levelPuzzle(12);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => {
  h2hState.value = idleState();
  vi.useRealTimers();
});

const GUEST = { roomCode: 'ABC234', challenge: 'guest' as const, started: true };
/** A parked campaign game with the player in the room of the challenge. */
async function parkedGuest(): Promise<{ b: FlowBench; before: ReturnType<typeof see> }> {
  const b = flowBench(runningGame(SOLO, tick));
  const before = see(b.tab);
  b.inbox.invites.value = [invite('ABC234')];
  await b.flow.join(invite('ABC234'));
  return { b, before };
}

describe('what restore() answers', () => {
  it('restored: the game is back behind the Welcome back hold, on its own screens', async () => {
    const { b, before } = await parkedGuest();
    await b.flow.onExit(GUEST);
    expect(b.tab.store.held.value).toBe(true);
    expect(b.tab.nav.stack.value).toEqual(['home', 'levels', 'play']);
    expect(b.disk.parked).toBeNull();
    expect(b.said).toEqual([]);
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
  });

  it('superseded: the newer progress stays and the screens go where the parked stack says', async () => {
    const { b } = await parkedGuest();
    playTheMatch(b.room(), 2);
    // The same level moved on in the normal save while the match ran (a sync from another device).
    b.tab.store.updateSave((s) => ({ ...s, levels: { ...s.levels, 12: { ...(s.levels['12'] as NonNullable<(typeof s.levels)[string]>), elapsed: 999, hintsUsed: 2 } } }));
    const saved = b.disk.save.levels['12'];
    await b.flow.onExit(GUEST);
    expect(b.disk.parked).toBeNull();
    expect(b.disk.stale).not.toBeNull();
    expect(b.disk.save.levels['12']).toEqual(saved);
    expect(b.tab.store.held.value).toBe(false);
    expect(b.tab.nav.stack.value).toEqual(['home', 'levels']); // the screens under the board that was not put back
    expect(b.said).toEqual(['Go!']); // the match's own start, and nothing about the game
  });

  it('timed: a race is running, so the game stays parked and is put back when the race is over', async () => {
    const { b, before } = await parkedGuest();
    const race: RaceInfo = { date: '2026-11-18', startedAt: Date.now(), serverOffset: 0, token: 'tok', mistakes: 0, log: [], logOk: true };
    b.tab.store.setRace(race);
    await b.flow.onExit(GUEST);
    expect(b.disk.parked).not.toBeNull();
    expect(b.log.filter((l) => l === 'restore')).toHaveLength(1);
    tick(600_000);
    expect(b.log.filter((l) => l === 'restore')).toHaveLength(1); // it waits; it does not poll
    b.tab.store.setRace(null);
    await b.flow.settled();
    expect(b.log.filter((l) => l === 'restore')).toHaveLength(2);
    expect(b.disk.parked).toBeNull();
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
  });

});

describe('what restore() answers when nothing can be put back', () => {
  it('failed: the key is kept, the error is in the error list, and the player is told the game is safe', async () => {
    const { b } = await parkedGuest();
    const text = b.disk.parked;
    b.disk.faults.removeFails = true;
    await b.flow.onExit(GUEST);
    expect(b.disk.parked).toBe(text);
    expect(b.tab.errors).toHaveLength(1);
    expect(b.said).toEqual(['Your game is safe. It comes back the next time you open StinkDoku.']);
  });

  it('none: a room-code match parked nothing, so nothing changes and nothing is said', async () => {
    const b = flowBench();
    b.tab.nav.push('h2h');
    await b.flow.onExit({ roomCode: 'ABC234', challenge: null, started: true });
    expect(b.log).toEqual(['restore']);
    expect(b.tab.nav.stack.value).toEqual(['home', 'h2h']);
    expect(b.said).toEqual([]);
  });
});

describe('the challenger leaving', () => {
  it('before the match: the cancel route is called, and my challenge is forgotten', async () => {
    const b = flowBench();
    b.inbox.setOutgoing(outgoing('NEW234'));
    await b.flow.onExit({ roomCode: 'NEW234', challenge: 'host', started: false });
    expect(b.log).toEqual(['cancel NEW234', 'restore']);
    expect(b.inbox.outgoing.value).toBeNull();
  });

  it('after a match there is nothing to cancel, and a guest never cancels', async () => {
    const b = flowBench();
    await b.flow.onExit({ roomCode: 'NEW234', challenge: 'host', started: true });
    await b.flow.onExit({ roomCode: 'NEW234', challenge: 'guest', started: false });
    await b.flow.onExit({ roomCode: 'ABC234', challenge: null, started: false });
    expect(b.log).toEqual(['restore', 'restore', 'restore']);
  });
});
