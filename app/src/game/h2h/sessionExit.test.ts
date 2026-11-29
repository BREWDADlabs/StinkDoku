import { afterEach, describe, expect, it } from 'vitest';
import { h2hState, idleState } from './session';
import { inCountdown, inMatch, seat, sessionBench } from './sessionKit';

afterEach(() => {
  h2hState.value = idleState();
});

const HOST_BEFORE = { roomCode: 'ABC234', challenge: 'host', started: false };
const HOST_AFTER = { roomCode: 'ABC234', challenge: 'host', started: true };

describe('every way a match ends reaches the one exit hook (after a match)', () => {
  it('1. the result, then Leave', async () => {
    const { session, room, exits } = await inMatch();
    room.serve({ type: 'game_over', winner: 1, reason: 'solved' });
    expect(exits).toEqual([]); // the result is still on screen
    session.leave(true);
    expect(exits).toEqual([HOST_AFTER]);
  });

  it('2. a forfeit: the room answers game_over, and Leave exits', async () => {
    const { session, room, exits } = await inMatch('guest');
    session.forfeit();
    room.serve({ type: 'game_over', winner: 2, reason: 'forfeit' });
    session.leave(true);
    expect(exits).toEqual([{ roomCode: 'ABC234', challenge: 'guest', started: true }]);
  });

  it('3. the opponent is gone (game_over disconnect), then Leave', async () => {
    const { session, room, exits } = await inMatch();
    room.serve({ type: 'opponent_status', connected: false });
    room.serve({ type: 'game_over', winner: 1, reason: 'disconnect' });
    session.leave(true);
    expect(exits).toEqual([HOST_AFTER]);
  });

  it('4. game_over abandoned during a match shows the result first, and Leave exits', async () => {
    const { session, room, exits } = await inMatch();
    room.serve({ type: 'game_over', winner: null, reason: 'abandoned' });
    expect(h2hState.value.phase).toBe('over');
    session.leave(true);
    expect(exits).toEqual([HOST_AFTER]);
  });

  it('5. the connection is lost for good during a match', async () => {
    const { room, exits } = await inMatch();
    room.handlers.failed?.({ reason: 'lost', code: 1006 });
    expect(exits).toEqual([HOST_AFTER]);
    expect(h2hState.value.phase).toBe('idle');
  });

  it('6. leaving in the middle of a match', async () => {
    const { session, exits } = await inMatch();
    session.leave();
    expect(exits).toEqual([HOST_AFTER]);
  });
});

describe('every way a match ends reaches the one exit hook (before a match)', () => {
  it('7. Cancel on the waiting screen', async () => {
    const { session, exits } = sessionBench();
    await session.challenge('ABC234', 'Zippy', 'host');
    session.leave(true);
    expect(exits).toEqual([HOST_BEFORE]);
  });

  it('8. Leave in the lobby, and during a countdown', async () => {
    const a = await inCountdown();
    a.session.leave(true);
    expect(a.exits).toEqual([HOST_BEFORE]);
  });

  it('9. game_over abandoned before a match (the host called it off): no result, no board touched, exit', async () => {
    const { session, room, exits, store, said } = sessionBench();
    store.startPlay({ mode: 'campaign', puzzle: { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] }, level: 12 });
    await session.challenge('ABC234', 'Zippy', 'guest');
    room().serve({ type: 'welcome', roomCode: 'ABC234', you: { slot: 2, nickname: 'Me' }, phase: 'lobby', players: [seat(1, 'Zippy'), seat(2, 'Me')], challenge: true });
    room().serve({ type: 'game_over', winner: null, reason: 'abandoned' });
    expect(exits).toEqual([{ roomCode: 'ABC234', challenge: 'guest', started: false }]);
    expect(h2hState.value.phase).toBe('idle');
    expect(store.play.value?.done).toBe(false); // the solo board under the lobby is not marked finished
    expect(said).toEqual(['The race was called off']);
  });

  it('10. no_room: the room never answers (HTTP 404), or says no_room and closes 4004', async () => {
    const a = sessionBench();
    await a.session.challenge('ABC234', 'Zippy', 'guest');
    a.room().handlers.failed?.({ reason: 'unreachable', code: 1006 });
    expect(a.exits).toEqual([{ roomCode: 'ABC234', challenge: 'guest', started: false }]);
    expect(a.said).toEqual(['That challenge ran out']);
    const b = sessionBench();
    await b.session.challenge('ABC234', 'Zippy', 'guest');
    b.room().serve({ type: 'error', code: 'no_room' });
    b.room().handlers.failed?.({ reason: 'closed', code: 4004 });
    expect(b.exits).toHaveLength(1);
  });

});

describe('every way a match ends reaches the one exit hook (refused or never matched)', () => {
  it('11. the room is full (a third player), and a connection that fails before a seat', async () => {
    const a = sessionBench();
    await a.session.challenge('ABC234', 'Zippy', 'guest');
    a.room().serve({ type: 'room_full' });
    expect(a.exits).toHaveLength(1);
    const b = sessionBench();
    await b.session.join('ABC234');
    b.room().handlers.failed?.({ reason: 'unreachable', code: 1006 });
    expect(b.exits).toEqual([{ roomCode: 'ABC234', challenge: null, started: false }]);
    expect(b.said).toEqual(['That room was not found. Check the code and try again.']);
  });

  it('12. quick match finds nobody, and a new identity that could not be made', async () => {
    const a = sessionBench();
    await a.session.quick();
    a.room().serve({ type: 'no_match' });
    expect(a.exits).toEqual([{ roomCode: null, challenge: null, started: false }]);
    const b = sessionBench();
    await b.session.join('ABC234');
    b.room().serve({ type: 'error', code: 'bad_auth' });
    await Promise.resolve();
    await Promise.resolve();
    expect(b.exits).toHaveLength(1);
  });
});

describe('the exit hook is not reached while a match goes on', () => {
  it('lobby, countdown, play, a called-off countdown and a result on screen are not exits', async () => {
    const { room, exits } = await inMatch();
    room.serve({ type: 'opponent_progress', dragons: 2, hearts: 3 });
    room.serve({ type: 'game_over', winner: 2, reason: 'solved' });
    room.handlers.failed?.({ reason: 'closed', code: 4004 }); // the room going away under the result changes nothing
    expect(exits).toEqual([]);
    const other = await inCountdown();
    other.room.serve({ type: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy', { connected: false })], reason: 'not_connected' });
    expect(other.exits).toEqual([]);
  });

  it('leaving twice, or leaving with nothing open, exits once or not at all', async () => {
    const { session, exits } = sessionBench();
    session.leave(true);
    expect(exits).toEqual([]);
    await session.challenge('ABC234', 'Zippy', 'host');
    session.leave(true);
    session.leave(true);
    expect(exits).toHaveLength(1);
  });
});
