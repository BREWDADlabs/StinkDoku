import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createRoom } from '../../src/worker/rooms.js';
import { inviteRow, newPlayer, send } from './invite-kit.js';
import { connect } from './live-kit.js';
import { challengeRoom, countingDown, fire, join, openRoom, patchState, pause, roomInfo, roomOf, roomState, settled, upgradeRoom } from './challenge-room-kit.js';

// How a challenge room ends without a match (docs/FRIENDS_PROTOCOL.md section 7):
// the host cancels or leaves, the guest never arrives, or the invitation and the lobby run out.
const GONE = { initialized: false };
const alarmOf = (code) => runInDurableObject(roomOf(code), (room) => room.ctx.storage.getAlarm());

describe('the host cancels in the lobby', () => {
  it('with no host socket at all: the room ends, and a guest who is mid-join gets no_room and close 4004', async () => {
    const { host, guest, code } = await challengeRoom();
    expect((await send(guest, 'accept', code)).status).toBe(200);
    const midJoin = await openRoom(code); // the socket is open, hello not yet said
    expect((await send(host, 'cancel', code)).body).toEqual({ error: 'invite_conflict', state: 'accepted' });
    expect(await roomInfo(code)).toEqual(GONE);
    midJoin.hello(guest, { auto: true });
    expect((await midJoin.waitFor('error'))[0]).toEqual({ type: 'error', code: 'no_room' });
    expect((await midJoin.waitClosed()).code).toBe(4004);
    // A guest who opens the socket only now is refused before any upgrade.
    const late = await upgradeRoom(code);
    expect(late.status).toBe(404);
    expect(await late.json()).toEqual({ error: 'no_room' });
  });

  it('an open invitation: canceled, and the room is gone although the host never opened it', async () => {
    const { host, code } = await challengeRoom();
    expect((await send(host, 'cancel', code)).body).toEqual({ state: 'canceled' });
    expect(await roomInfo(code)).toEqual(GONE);
    expect((await inviteRow(code)).state).toBe('canceled');
  });

  it('with a host socket: everyone seated gets game_over abandoned and the room is gone', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    const guestSocket = await join(code, guest, { auto: false }); // an old client, so the two wait in the lobby
    expect((await send(host, 'cancel', code)).status).toBe(200);
    const over = { type: 'game_over', reason: 'abandoned', winner: null };
    expect((await hostSocket.waitFor('game_over'))[0]).toEqual(over);
    expect((await guestSocket.waitFor('game_over'))[0]).toEqual(over);
    expect(await roomInfo(code)).toEqual(GONE);
    expect((await env.DB.prepare('select count(*) as c from active_rooms where room_code = ?').bind(code).first()).c).toBe(0);
  });

  it('never forfeits a match: during the countdown and in the match the cancel does nothing to the room', async () => {
    const { host, code, hostSocket, guestSocket } = await countingDown();
    expect((await send(host, 'cancel', code)).status).toBe(409);
    expect((await roomState(code)).phase).toBe('countdown');
    expect(await roomOf(code).endLobbyForHost(host.playerId)).toEqual({ ok: false });
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    expect((await send(host, 'cancel', code)).status).toBe(409);
    expect(await roomOf(code).endLobbyForHost(host.playerId)).toEqual({ ok: false });
    await pause();
    expect((await roomState(code)).phase).toBe('playing');
    expect([...hostSocket.ofType('game_over'), ...guestSocket.ofType('game_over')]).toEqual([]);
    expect(await env.DB.prepare('select count(*) as c from h2h_matches where room_code = ?').bind(code).first()).toEqual({ c: 0 });
  });

  it('a room-code room is ended only for a player who sits in it, as before', async () => {
    const plain = await createRoom(env, 6);
    const [seated, stranger] = [await newPlayer(), await newPlayer()];
    await join(plain, seated);
    expect(await roomOf(plain).endLobbyForHost(stranger.playerId)).toEqual({ ok: false });
    expect((await roomInfo(plain)).phase).toBe('lobby');
    expect(await roomOf(plain).endLobbyForHost(seated.playerId)).toEqual({ ok: true });
    expect(await roomInfo(plain)).toEqual(GONE);
  });
});

describe('a lobby that ends closes its invitation', () => {
  it('the lobby timer cancels an invitation that is still open, by nobody, and tells the recipient', async () => {
    const { guest, code } = await challengeRoom();
    const ears = await connect(guest);
    await fire(code, 'lobby');
    expect(await roomInfo(code)).toEqual(GONE);
    expect(await inviteRow(code)).toMatchObject({ state: 'canceled', resolved_by: null });
    expect((await ears.waitFor('invite_gone'))[0]).toEqual({ type: 'invite_gone', roomCode: code, state: 'canceled' });
  });

  it('an accepted invitation stays accepted when its lobby ends', async () => {
    const { guest, code } = await challengeRoom();
    await send(guest, 'accept', code);
    await fire(code, 'lobby');
    expect((await inviteRow(code)).state).toBe('accepted');
  });
});

describe('the guest accepted but never connects', () => {
  it('the host is told after 20 seconds, through the room\'s one alarm, and the lobby timer still ends the room', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    const lobbyEnds = (await roomState(code)).deadlines.lobby;
    const before = Date.now();
    expect((await send(guest, 'accept', code)).status).toBe(200);
    const state = await roomState(code);
    expect(state.deadlines.guest).toBeGreaterThanOrEqual(before + 20_000);
    expect(state.deadlines.guest).toBeLessThanOrEqual(Date.now() + 20_000);
    expect(state.deadlines.lobby).toBe(lobbyEnds);
    expect(await alarmOf(code)).toBe(state.deadlines.guest); // the earliest deadline, on the same alarm
    expect(hostSocket.frames.filter((frame) => frame.reason)).toEqual([]);

    await fire(code, 'guest');
    const told = hostSocket.frames.at(-1);
    expect(told).toEqual({ type: 'lobby', players: [{ slot: 'p1', nickname: host.nickname, connected: true, ready: false, auto: true }], reason: 'guest_missing' });
    const after = await roomState(code);
    expect(after.phase).toBe('lobby');
    expect(typeof after.deadlines.guest).not.toBe('number');
    expect(await alarmOf(code)).toBe(lobbyEnds);

    await fire(code, 'lobby');
    expect((await hostSocket.waitFor('game_over'))[0]).toEqual({ type: 'game_over', reason: 'abandoned', winner: null });
    expect(await roomInfo(code)).toEqual(GONE);
  });

  it('a host who connects after the 20 seconds learns it from the first lobby frame', async () => {
    const { host, guest, code } = await challengeRoom();
    await send(guest, 'accept', code);
    await fire(code, 'guest');
    const hostSocket = await join(code, host);
    expect((await hostSocket.waitFor('lobby'))[0].reason).toBe('guest_missing');
  });

  it('a guest who arrives in time, or late, clears it: no notice, and the countdown starts', async () => {
    const inTime = await challengeRoom();
    const hostSocket = await join(inTime.code, inTime.host);
    await send(inTime.guest, 'accept', inTime.code);
    await join(inTime.code, inTime.guest);
    await hostSocket.waitFor('countdown');
    expect(hostSocket.frames.filter((frame) => frame.reason)).toEqual([]);

    const late = await challengeRoom();
    const waiting = await join(late.code, late.host);
    await send(late.guest, 'accept', late.code);
    await fire(late.code, 'guest');
    expect(waiting.frames.at(-1).reason).toBe('guest_missing');
    await join(late.code, late.guest);
    await waiting.waitFor('countdown');
    const lobbyFrames = waiting.ofType('lobby');
    expect('reason' in lobbyFrames.at(-1)).toBe(false);
  });

  it('a guest already seated when they accept sets no deadline', async () => {
    const { host, guest, code } = await challengeRoom();
    await join(code, host, { auto: false });
    await join(code, guest);
    await send(guest, 'accept', code);
    expect(typeof (await roomState(code)).deadlines.guest).not.toBe('number');
  });
});

describe('the invitation running out, the lobby deadline and an accept', () => {
  const expireInvite = (code, at) => env.DB.prepare('update h2h_invites set expires_at = ? where room_code = ?').bind(at, code).run();

  it('invitation ran out first, lobby still there: 410, and the room is not told to expect anybody', async () => {
    const { guest, code } = await challengeRoom();
    await expireInvite(code, Date.now() - 1);
    expect((await send(guest, 'accept', code)).body).toEqual({ error: 'invite_expired', state: 'expired' });
    const state = await roomState(code);
    expect(state.phase).toBe('lobby');
    expect(typeof state.deadlines.guest).not.toBe('number');
    expect((await inviteRow(code)).state).toBe('pending');
  });

  it('accepted in its last second with the lobby alive: 200, and the guest gets a match', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    await expireInvite(code, Date.now() + 1000);
    expect((await send(guest, 'accept', code)).body).toEqual({ state: 'accepted', roomCode: code, n: 6 });
    await join(code, guest);
    await hostSocket.waitFor('countdown');
  });

  it('lobby deadline passed but its alarm has not run yet: the room refuses the guest, so accept is 410', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    await patchState(code, (state) => { state.deadlines.lobby = Date.now() - 1; });
    expect((await send(guest, 'accept', code)).body).toEqual({ error: 'invite_expired', state: 'expired' });
    expect(typeof (await roomState(code)).deadlines.guest).not.toBe('number');
    // The alarm then ends the room for the host; the guest was never sent into it.
    await fire(code, 'lobby');
    expect((await hostSocket.waitFor('game_over'))[0].reason).toBe('abandoned');
    expect(await roomInfo(code)).toEqual(GONE);
    expect((await upgradeRoom(code)).status).toBe(404);
  });

  it('lobby alarm ran first: it closed the invitation, so the accept is told 409 canceled, every time', async () => {
    const { guest, code } = await challengeRoom();
    await fire(code, 'lobby');
    for (let i = 0; i < 2; i += 1) {
      expect((await send(guest, 'accept', code)).body).toEqual({ error: 'invite_conflict', state: 'canceled' });
    }
    expect(await roomInfo(code)).toEqual(GONE);
  });

  it('accept and the lobby alarm at the same moment: the guest is never sent into a room that is gone', async () => {
    for (let round = 0; round < 6; round += 1) {
      const { guest, code } = await challengeRoom();
      await patchState(code, (state) => { state.deadlines.lobby = Date.now() - 1; });
      const [accepted] = await Promise.all([send(guest, 'accept', code), fire(code, 'lobby').catch(() => {})]);
      await settled(code);
      expect(await roomInfo(code)).toEqual(GONE);
      expect([409, 410]).toContain(accepted.status);
    }
  });
});
