// The challenger's side: challenging from Friends parks the challenger's own open board the same way, and
// leaving the waiting screen cancels the challenge and puts the board back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import { h2hState, idleState } from '../h2h/session';
import type { RaceInfo } from '../store/types';
import { flowBench, playTheMatch, type FlowBench } from './flowKit';
import { parkedOn, runningGame, see, setStack } from './parkedKit';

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

/** A level left paused behind Home, and the player on the Friends screen. */
function onFriends(): FlowBench {
  const b = flowBench(runningGame(SOLO, tick));
  b.tab.store.pause();
  setStack(b.tab.nav, ['home', 'friends']);
  return b;
}

describe('challenging a friend', () => {
  it('parks the open board, then sends the challenge, then hosts the room with auto', async () => {
    const b = onFriends();
    expect(await b.flow.challenge(MOMO)).toBe(true);
    expect(b.log).toEqual(['park', 'challenge f1']);
    expect(parkedOn(b.disk)).toMatchObject({ roomCode: 'NEW234', level: 12, paused: true, nav: ['home', 'friends'] });
    expect(b.room().url).toContain('/h2h/rooms/NEW234/ws');
    expect(b.room().options).toEqual({ auto: true });
    expect(h2hState.value).toMatchObject({ phase: 'waiting', challenge: 'host', challenged: 'Momo' });
    expect(b.tab.nav.current.value).toBe('h2h');
  });

  it('notes the challenge in the inbox with nothing but what this device knows', async () => {
    const b = onFriends();
    await b.flow.challenge(MOMO);
    expect(b.inbox.outgoing.value).toEqual({ roomCode: 'NEW234', n: 9, toId: 'f1', toNickname: 'Momo', createdAt: Date.now(), expiresAt: Date.now() + 540_000, status: 'sent', away: true });
    const c = onFriends();
    await c.flow.challenge({ ...MOMO, state: 'online' });
    expect(c.inbox.outgoing.value).toMatchObject({ status: 'sent', away: false }); // the list showed them; still no claim it arrived
  });

  it('leaving the waiting screen cancels the challenge and puts the board back as it was', async () => {
    const b = onFriends();
    const before = see(b.tab);
    await b.flow.challenge(MOMO);
    b.session.leave(true);
    await b.flow.settled();
    expect(b.log).toEqual(['park', 'challenge f1', 'cancel NEW234', 'restore']);
    expect(b.disk.parked).toBeNull();
    expect(b.inbox.outgoing.value).toBeNull();
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
  });

  it('after the match the board is back, and nothing is canceled', async () => {
    const b = onFriends();
    const before = see(b.tab);
    await b.flow.challenge(MOMO);
    playTheMatch(b.room(), 1);
    b.session.leave(true);
    b.tab.nav.reset('home');
    await b.flow.settled();
    expect(b.log).toEqual(['park', 'challenge f1', 'restore']);
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
  });
});

describe('a challenge that cannot be sent', () => {
  async function failing(error: unknown): Promise<FlowBench> {
    const b = onFriends();
    const before = see(b.tab);
    b.fails.challenge = error;
    expect(await b.flow.challenge(MOMO)).toBe(false);
    expect(b.log).toEqual(['park', 'challenge f1', 'restore']);
    expect(b.disk.parked).toBeNull();
    expect(b.rooms).toHaveLength(0);
    expect(b.inbox.outgoing.value).toBeNull();
    b.tab.store.hold(false);
    expect(see(b.tab)).toEqual(before);
    return b;
  }

  it('the daily database allowance is used up: "resting until tomorrow", board put back', async () => {
    expect((await failing({ code: 'friends_resting', status: 503 })).said).toEqual(['Friend challenges are resting until tomorrow']);
  });

  it('the friend switched challenges off', async () => {
    expect((await failing({ code: 'challenges_off', status: 403 })).said).toEqual(['Momo is not taking challenges right now']);
  });

  it('no network', async () => {
    expect((await failing({ code: 'network', status: 0 })).said).toEqual(['Dragons need internet for that.']);
  });

  it('a park that fails sends no challenge', async () => {
    const b = onFriends();
    const before = see(b.tab);
    b.disk.faults.writeThrows = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    expect(await b.flow.challenge(MOMO)).toBe(false);
    expect(b.log).toEqual(['park']);
    expect(b.said).toEqual(['Could not save your game, so the challenge was not joined']);
    expect(see(b.tab)).toEqual(before);
  });

  it('during a Daily Race nothing is parked, sent or paused', async () => {
    const b = flowBench();
    const race: RaceInfo = { date: '2026-11-18', startedAt: Date.now(), serverOffset: 0, token: 'tok', mistakes: 0, log: [], logOk: true };
    b.tab.store.startPlay({ mode: 'race', puzzle: SOLO, date: '2026-11-18' });
    b.tab.store.setRace(race);
    setStack(b.tab.nav, ['home', 'friends']);
    const pause = vi.spyOn(b.tab.store, 'pause');
    tick(1000);
    expect(await b.flow.challenge(MOMO)).toBe(false);
    expect(b.log).toEqual([]);
    expect(b.said).toEqual(['Finish your race first, then challenge a friend']);
    expect(pause).not.toHaveBeenCalled();
    tick(1000);
    expect(b.tab.store.elapsedMs.value).toBe(2000);
  });
});
