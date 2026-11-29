import { afterEach, describe, expect, it } from 'vitest';
import { h2hState, idleState } from './session';
import { inCountdown, MATCH, seat, sessionBench } from './sessionKit';

afterEach(() => {
  h2hState.value = idleState();
});

describe('hello in a room opened by a friend challenge', () => {
  it('host and guest both say auto', async () => {
    for (const role of ['host', 'guest'] as const) {
      const { session, room } = sessionBench();
      expect(await session.challenge('abc234', 'Zippy', role)).toBe(true);
      expect(room().url).toContain('/h2h/rooms/ABC234/ws');
      expect(room().options).toEqual({ auto: true });
      expect(h2hState.value).toMatchObject({ phase: 'waiting', roomCode: 'ABC234', challenge: role, challenged: 'Zippy' });
      h2hState.value = idleState();
    }
  });

  it('room-code rooms and quick match say hello with no auto', async () => {
    const a = sessionBench();
    await a.session.create();
    expect(a.room().options).toBeUndefined();
    const b = sessionBench();
    await b.session.join('ABC234');
    expect(b.room().options).toBeUndefined();
    expect(h2hState.value.challenge).toBeNull();
    const c = sessionBench();
    await c.session.quick();
    expect(c.room().options).toBeUndefined();
  });

  it('a challenge with a bad room code, or with no identity, connects nothing and says so', async () => {
    const a = sessionBench();
    expect(await a.session.challenge('AB', 'Zippy', 'guest')).toBe(false);
    const b = sessionBench({ ensureIdentity: async () => false });
    expect(await b.session.challenge('ABC234', 'Zippy', 'guest')).toBe(false);
    expect(a.rooms).toHaveLength(0);
    expect(b.rooms).toHaveLength(0);
  });
});

describe('the room starts by itself', () => {
  it('auto is in force when the room is a challenge and every seated player said auto', async () => {
    const { session, room } = sessionBench();
    await session.challenge('ABC234', 'Zippy', 'host');
    room().serve({ type: 'welcome', roomCode: 'ABC234', you: { slot: 1, nickname: 'Me' }, phase: 'lobby', players: [seat(1, 'Me')], challenge: true });
    expect(h2hState.value).toMatchObject({ phase: 'lobby', auto: true, notice: null });
    room().serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy')] });
    expect(h2hState.value.auto).toBe(true);
  });

  it('with a v106 opponent (no auto) the room is not automatic, and ready is sent by the Ready button', async () => {
    const { session, room } = sessionBench();
    await session.challenge('ABC234', 'Zippy', 'host');
    room().serve({ type: 'welcome', roomCode: 'ABC234', you: { slot: 1, nickname: 'Me' }, phase: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy', { auto: false })], challenge: true });
    expect(h2hState.value.auto).toBe(false);
    expect(session.ready()).toBe(true);
    expect(room().sent).toContainEqual({ type: 'ready' });
  });

  it('a server older than challenge rooms (no challenge key) is not automatic either', async () => {
    const { session, room } = sessionBench();
    await session.challenge('ABC234', 'Zippy', 'guest');
    room().serve({ type: 'welcome', you: { slot: 2 }, players: [{ slot: 1, nickname: 'Zippy' }, { slot: 2, nickname: 'Me' }] });
    expect(h2hState.value.auto).toBe(false);
  });

  it('a room-code room is never automatic, whatever its frames carry', async () => {
    const { session, room } = sessionBench();
    await session.join('ABC234');
    room().serve({ type: 'welcome', you: { slot: 1 }, players: [seat(1, 'Me'), seat(2, 'Zippy')], challenge: true });
    expect(h2hState.value.auto).toBe(false);
  });
});

describe('lobby frames with a reason', () => {
  it('not_connected cancels the countdown on screen, and no start follows it', async () => {
    const { room, store } = await inCountdown();
    expect(h2hState.value.phase).toBe('countdown');
    room.serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy', { connected: false })], reason: 'not_connected' });
    expect(h2hState.value).toMatchObject({ phase: 'lobby', notice: 'not_connected' });
    expect(h2hState.value.players[1]?.connected).toBe(false);
    room.serve({ type: 'start', startedAt: 5 }); // a late start of the called-off countdown must not open a board
    expect(h2hState.value.phase).toBe('lobby');
    expect(store.mode.value).not.toBe('h2h');
  });

  it('the next countdown is a new one and starts the match', async () => {
    const { room, store } = await inCountdown();
    room.serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy', { connected: false })], reason: 'not_connected' });
    room.serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy')] });
    expect(h2hState.value.notice).toBeNull();
    room.serve({ type: 'countdown', startsAt: 9, n: 6, regions: MATCH.regions });
    room.serve({ type: 'start', startedAt: 10 });
    expect(h2hState.value.phase).toBe('playing');
    expect(store.mode.value).toBe('h2h');
  });

  it('a lobby frame without a reason during a countdown changes nothing (room-code rooms send those)', async () => {
    const { room } = await inCountdown();
    room.serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy')] });
    expect(h2hState.value.phase).toBe('countdown');
    room.serve({ type: 'start', startedAt: 2 });
    expect(h2hState.value.phase).toBe('playing');
  });

  it('guest_missing is kept until a lobby frame comes without it', async () => {
    const { session, room } = sessionBench();
    await session.challenge('ABC234', 'Zippy', 'host');
    room().serve({ type: 'welcome', roomCode: 'ABC234', you: { slot: 1, nickname: 'Me' }, phase: 'lobby', players: [seat(1, 'Me')], challenge: true });
    room().serve({ type: 'lobby', players: [seat(1, 'Me')], reason: 'guest_missing' });
    expect(h2hState.value).toMatchObject({ phase: 'lobby', notice: 'guest_missing' });
    room().serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy')] });
    expect(h2hState.value.notice).toBeNull();
  });

  it('an unknown reason is ignored', async () => {
    const { room } = await inCountdown();
    room.serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy')], reason: 'something_new' });
    expect(h2hState.value).toMatchObject({ phase: 'countdown', notice: null });
  });
});
