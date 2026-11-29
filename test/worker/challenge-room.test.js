import { publicNickname } from '../../src/worker/nickname.js';
import { env, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createRoom } from '../../src/worker/rooms.js';
import { newPlayer, send } from './invite-kit.js';
import { challengeRoom, countingDown, fire, join, openRoom, patchState, pause, roomOf, roomState } from './challenge-room-kit.js';

// The match-start protocol of a friend challenge (docs/FRIENDS_PROTOCOL.md section 7).
// The room starts the countdown by itself, and only when both players are connected and both are
// new clients (`auto`).
const seatOf = (state, player) => Object.values(state.players).find((seat) => seat.playerId === player.playerId);

describe('a challenge room knows its two players', () => {
  it('the challenge route stores host and guest; a room-code room has neither', async () => {
    const { host, guest, code } = await challengeRoom();
    expect((await roomState(code)).challenge).toEqual({ hostId: host.playerId, guestId: guest.playerId });
    const plain = await createRoom(env, 6);
    expect('challenge' in (await roomState(plain))).toBe(false);
  });

  it('welcome says it is a challenge and every player entry carries auto', async () => {
    const { host, code } = await challengeRoom();
    const socket = await join(code, host);
    const welcome = socket.last('welcome');
    expect(welcome.challenge).toBe(true);
    expect(welcome.players).toEqual([{ slot: 'p1', nickname: host.nickname, connected: true, ready: false, auto: true }]);
    expect((await socket.waitFor('lobby'))[0]).toEqual({ type: 'lobby', players: welcome.players });
  });

  it('a room-code room sends exactly the frames it always did, whatever the client says', async () => {
    const plain = await createRoom(env, 6);
    const player = await newPlayer();
    const socket = await join(plain, player);
    const welcome = socket.last('welcome');
    expect(Object.keys(welcome)).toEqual(['type', 'roomCode', 'you', 'phase', 'players']);
    // Outside a challenge the room shows the player's public name (never a typed one), see nickname.js.
    expect(welcome.players).toEqual([{ slot: 'p1', nickname: publicNickname(player.playerId, player.nickname), connected: true, ready: false }]);
    const other = await join(plain, await newPlayer());
    await pause();
    // Two new clients in a room-code room: nothing starts by itself.
    expect((await roomState(plain)).phase).toBe('lobby');
    expect(other.ofType('countdown')).toEqual([]);
  });

  it('a third player is refused with room_full and close 4002, before and after the seats fill', async () => {
    const { host, guest, code } = await challengeRoom();
    const early = await openRoom(code);
    early.hello(await newPlayer(), { auto: true });
    expect((await early.waitFor('room_full'))[0]).toEqual({ type: 'room_full' });
    expect((await early.waitClosed()).code).toBe(4002);
    expect((await roomState(code)).players).toEqual({});

    await join(code, host);
    await join(code, guest);
    const late = await openRoom(code);
    late.hello(await newPlayer(), { auto: true });
    expect((await late.waitClosed()).code).toBe(4002);
    const state = await roomState(code);
    expect(Object.values(state.players).map((seat) => seat.playerId).sort()).toEqual([host.playerId, guest.playerId].sort());
  });
});

describe('the start rule', () => {
  it('nothing starts while one player waits alone', async () => {
    const { host, code } = await challengeRoom();
    const socket = await join(code, host);
    await pause();
    expect(socket.ofType('countdown')).toEqual([]);
    expect((await roomState(code)).phase).toBe('lobby');
  });

  it('both connected and both auto: the room starts the countdown itself, and then the match, with no ready', async () => {
    const { host, guest, code, hostSocket, guestSocket } = await countingDown();
    const state = await roomState(code);
    expect(state.phase).toBe('countdown');
    expect(seatOf(state, host).ready).toBe(false);
    expect(seatOf(state, guest).ready).toBe(false);
    const [countdown] = hostSocket.ofType('countdown');
    expect(countdown).toMatchObject({ type: 'countdown', n: 6 });
    expect(countdown.startsAt - Date.now()).toBeGreaterThan(2000);
    expect(countdown.startsAt - Date.now()).toBeLessThanOrEqual(3000);
    expect(guestSocket.ofType('countdown')).toEqual([countdown]);

    await fire(code, 'start');
    await hostSocket.waitFor('start');
    await guestSocket.waitFor('start');
    expect((await roomState(code)).phase).toBe('playing');
  });

  it('the order of arrival does not matter: the guest may be first', async () => {
    const { host, guest, code } = await challengeRoom();
    await send(guest, 'accept', code);
    const guestSocket = await join(code, guest);
    expect(guestSocket.last('welcome').you.slot).toBe('p1');
    const hostSocket = await join(code, host);
    await hostSocket.waitFor('countdown');
    await guestSocket.waitFor('countdown');
  });

  it('a ready message in such a room is harmless: before the guest, during the countdown and in the match', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    hostSocket.say({ type: 'ready' });
    await pause();
    expect((await roomState(code)).phase).toBe('lobby');
    const guestSocket = await join(code, guest);
    await guestSocket.waitFor('countdown');
    guestSocket.say({ type: 'ready' });
    hostSocket.say({ type: 'ready' });
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    hostSocket.say({ type: 'ready' });
    await pause();
    expect((await roomState(code)).phase).toBe('playing');
    expect(hostSocket.ofType('countdown')).toHaveLength(1);
    expect([...hostSocket.ofType('error'), ...guestSocket.ofType('error')]).toEqual([]);
  });
});

describe('a player without auto (the v106 client)', () => {
  it('one new and one old client: nothing starts by itself, both see who is old, and Ready works as before', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    const guestSocket = await join(code, guest, { auto: false });
    await pause();
    expect((await roomState(code)).phase).toBe('lobby');
    expect(hostSocket.ofType('countdown')).toEqual([]);
    expect(hostSocket.last('lobby').players.map((entry) => entry.auto)).toEqual([true, false]);
    expect(guestSocket.last('welcome').players.map((entry) => entry.auto)).toEqual([true, false]);

    hostSocket.say({ type: 'ready' });
    await pause();
    expect((await roomState(code)).phase).toBe('lobby');
    guestSocket.say({ type: 'ready' });
    await hostSocket.waitFor('countdown');
    await guestSocket.waitFor('countdown');

    // As before: a drop during this countdown does not call it off, the match starts and the
    // 30-second reconnect window of a running match takes over.
    await guestSocket.hangUp();
    expect((await roomState(code)).phase).toBe('countdown');
    expect(hostSocket.frames.filter((frame) => frame.reason)).toEqual([]);
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    expect((await roomState(code)).phase).toBe('playing');
  });

  it('two old clients: the Ready flow, in either order of connecting', async () => {
    const { host, guest, code } = await challengeRoom();
    const guestSocket = await join(code, guest, { auto: false });
    const hostSocket = await join(code, host, { auto: false });
    await pause();
    expect((await roomState(code)).phase).toBe('lobby');
    guestSocket.say({ type: 'ready' });
    hostSocket.say({ type: 'ready' });
    await hostSocket.waitFor('countdown');
    await fire(code, 'start');
    await guestSocket.waitFor('start');
  });

  it('an old client that comes back as a new one makes the room start by itself', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    const old = await join(code, guest, { auto: false });
    await old.hangUp();
    const fresh = await join(code, guest);
    await fresh.waitFor('countdown');
    await hostSocket.waitFor('countdown');
  });
});

describe('a player missing at the start', () => {
  it('a drop during the countdown calls it off at once with a clear frame; no match starts', async () => {
    const { guest, code, hostSocket, guestSocket } = await countingDown();
    await guestSocket.hangUp();
    const state = await roomState(code);
    expect(state.phase).toBe('lobby');
    expect(typeof state.deadlines.start).not.toBe('number');
    const frame = hostSocket.frames.at(-1);
    expect(frame).toMatchObject({ type: 'lobby', reason: 'not_connected' });
    expect(frame.players.find((entry) => entry.nickname === guest.nickname).connected).toBe(false);
    // The lobby that follows a called-off countdown lasts a minute.
    expect(state.deadlines.lobby - Date.now()).toBeGreaterThan(55_000);
    expect(state.deadlines.lobby - Date.now()).toBeLessThanOrEqual(60_000);
    await runDurableObjectAlarm(roomOf(code));
    expect(hostSocket.ofType('start')).toEqual([]);
    expect((await roomState(code)).phase).toBe('lobby');
  });

  it('the countdown starts again when the player is back, and the match then starts for both', async () => {
    const { guest, code, hostSocket, guestSocket } = await countingDown();
    const first = hostSocket.last('countdown');
    await guestSocket.hangUp();
    await pause(20);
    const back = await join(code, guest);
    expect(back.last('welcome').phase).toBe('lobby');
    const again = (await hostSocket.waitFor('countdown', 2))[1];
    expect(again.startsAt).toBeGreaterThan(first.startsAt);
    expect((await back.waitFor('countdown'))[0]).toEqual(again);
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    await back.waitFor('start');
    expect((await roomState(code)).phase).toBe('playing');
  });

  it('the host dropping is the same: the guest gets the frame and the countdown restarts', async () => {
    const { host, code, hostSocket, guestSocket } = await countingDown();
    await hostSocket.hangUp();
    expect(guestSocket.frames.at(-1)).toMatchObject({ type: 'lobby', reason: 'not_connected' });
    const back = await join(code, host);
    await back.waitFor('countdown');
    await guestSocket.waitFor('countdown', 2);
  });

  it('the end of the countdown checks again: a player not connected then means lobby, not start', async () => {
    const { guest, code, hostSocket } = await countingDown();
    // As if the close of the guest's socket never reached the room.
    await patchState(code, (state) => { Object.values(state.players).find((seat) => seat.playerId === guest.playerId).connected = false; });
    await fire(code, 'start');
    expect(hostSocket.frames.at(-1)).toMatchObject({ type: 'lobby', reason: 'not_connected' });
    expect(hostSocket.ofType('start')).toEqual([]);
    expect((await roomState(code)).phase).toBe('lobby');
  });

  it('an older socket of the same player closing is not a drop', async () => {
    const { guest, code, hostSocket, guestSocket } = await countingDown();
    const newer = await join(code, guest);
    expect((await newer.waitFor('countdown'))[0]).toEqual(hostSocket.last('countdown'));
    await guestSocket.hangUp();
    const state = await roomState(code);
    expect(state.phase).toBe('countdown');
    expect(seatOf(state, guest).connected).toBe(true);
    await fire(code, 'start');
    await newer.waitFor('start');
    await hostSocket.waitFor('start');
  });

  it('both gone during the countdown: the room goes back to its lobby and ends a minute later', async () => {
    const { code, hostSocket, guestSocket } = await countingDown();
    await hostSocket.hangUp();
    await guestSocket.hangUp();
    expect((await roomState(code)).phase).toBe('lobby');
    await fire(code, 'lobby');
    expect(await roomOf(code).info()).toEqual({ initialized: false });
  });
});
