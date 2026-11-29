import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { mergePlayers } from '../../src/worker/link.js';
import { call, challenge, inviteRow, listOf, newPlayer, pair, send, setSwitches } from './invite-kit.js';
import { connect, idle } from './live-kit.js';
import { challengeRoom, countingDown, fire, join, openRoom, pause, roomInfo, roomOf, roomState, settled } from './challenge-room-kit.js';

// A whole friend challenge over two sockets, what friends see of it (`match` in the friends
// list, docs/FRIENDS_PROTOCOL.md sections 3.4 and 6), and a merged player's seat.
const stateOf = async (viewer, friend) => (await call(viewer, 'GET', '/friends')).body.friends.find((entry) => entry.id === friend.playerId).state;
const activeRows = async (code) => (await env.DB.prepare('select player_id, playing from active_rooms where room_code = ? order by player_id').bind(code).all()).results;

async function solve(socket, solution, n = 6) {
  for (let row = 0; row < n; row += 1) {
    socket.say({ type: 'mark', seq: row + 1, index: row * n + solution[row], mark: 2 });
    const results = await socket.waitFor('mark_result', row + 1);
    expect(results[row]).toMatchObject({ seq: row + 1, ok: true, mark: 2 });
  }
}

describe('a friend challenge from create to a win, over two sockets', () => {
  it('create, see it, accept, countdown without Ready, marks, win', async () => {
    const { challenger: host, recipient: guest } = await pair();
    const created = await challenge(host, guest);
    expect(created.status).toBe(200);
    const code = created.body.roomCode;
    const hostSocket = await join(code, host);
    expect(hostSocket.last('welcome')).toMatchObject({ roomCode: code, phase: 'lobby', challenge: true, you: { slot: 'p1', nickname: host.nickname } });

    expect((await listOf(guest)).body.challenges.map((entry) => entry.roomCode)).toEqual([code]);
    expect((await send(guest, 'accept', code)).body).toEqual({ state: 'accepted', roomCode: code, n: 6 });
    const guestSocket = await join(code, guest);
    expect(guestSocket.last('welcome')).toMatchObject({ phase: 'lobby', challenge: true, you: { slot: 'p2', nickname: guest.nickname } });

    const [countdown] = await hostSocket.waitFor('countdown');
    expect((await guestSocket.waitFor('countdown'))[0]).toEqual(countdown);
    expect(countdown.regions).toHaveLength(36);
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    await guestSocket.waitFor('start');

    const { solution } = await roomState(code);
    // The host places one dragon, the guest solves the board.
    hostSocket.say({ type: 'mark', seq: 1, index: solution[0], mark: 2 });
    expect((await guestSocket.waitFor('opponent_progress'))[0]).toEqual({ type: 'opponent_progress', dragons: 1, hearts: 3 });
    await solve(guestSocket, solution);
    const over = { type: 'game_over', reason: 'solved', winner: 'p2' };
    expect((await guestSocket.waitFor('game_over'))[0]).toEqual(over);
    expect((await hostSocket.waitFor('game_over'))[0]).toEqual(over);
    expect(hostSocket.ofType('opponent_progress').at(-1)).toEqual({ type: 'opponent_progress', dragons: 6, hearts: 3 });

    await settled(code);
    const match = await env.DB.prepare('select * from h2h_matches where room_code = ?').bind(code).first();
    expect(match).toMatchObject({ p1: host.playerId, p2: guest.playerId, winner: guest.playerId, reason: 'solved', n: 6 });
    expect((await inviteRow(code)).state).toBe('accepted');
    expect((await roomInfo(code)).phase).toBe('finished');
    // Neither of them was ever asked for a Ready, and nobody was told anything went wrong.
    expect([...hostSocket.ofType('error'), ...guestSocket.ofType('error')]).toEqual([]);
    expect([...hostSocket.frames, ...guestSocket.frames].filter((frame) => frame.reason && frame.type === 'lobby')).toEqual([]);
  });

  it('a rematch in a challenge room still takes both votes, then counts down', async () => {
    const { code, hostSocket, guestSocket } = await countingDown();
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    hostSocket.say({ type: 'forfeit' });
    await guestSocket.waitFor('game_over');
    hostSocket.say({ type: 'rematch' });
    await pause();
    expect(hostSocket.ofType('countdown')).toHaveLength(1);
    guestSocket.say({ type: 'rematch' });
    await hostSocket.waitFor('countdown', 2);
    await fire(code, 'start');
    await guestSocket.waitFor('start', 2);
  });
});

describe('what friends see: match means countdown or playing', () => {
  it('online in the lobby, match from the countdown, online again the moment the match ends', async () => {
    const { host, guest, code } = await challengeRoom();
    await setSwitches(host, { showOnline: true });
    const eyes = await connect(guest); // the guest is the host's friend and is watching
    await connect(host);
    await eyes.waitFor('friend');
    const hostSocket = await join(code, host);
    expect(await stateOf(guest, host)).toBe('online');
    expect(await activeRows(code)).toEqual([{ player_id: host.playerId, playing: 0 }]);

    await send(guest, 'accept', code);
    const guestSocket = await join(code, guest);
    await hostSocket.waitFor('countdown');
    expect((await eyes.waitFor('friend', 2))[1]).toEqual({ type: 'friend', id: host.playerId, state: 'match' });
    expect(await stateOf(guest, host)).toBe('match');
    expect((await activeRows(code)).map((row) => row.playing)).toEqual([1, 1]);
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    expect(await stateOf(guest, host)).toBe('match');

    guestSocket.say({ type: 'forfeit' });
    await hostSocket.waitFor('game_over');
    expect((await eyes.waitFor('friend', 3))[2]).toEqual({ type: 'friend', id: host.playerId, state: 'online' });
    expect(await stateOf(guest, host)).toBe('online');
    // The rows stay until the room is cleaned up (delete my data and a merge find the room by them).
    expect((await activeRows(code)).map((row) => row.playing)).toEqual([0, 0]);
    await idle(host);
    await fire(code, 'cleanup');
    expect(await activeRows(code)).toEqual([]);
    await pause();
    expect(eyes.ofType('friend')).toHaveLength(3); // the cleanup of a room nobody was playing in tells nobody
  });

  it('a countdown that is called off is not a match any more', async () => {
    const { host, guest, code, guestSocket } = await countingDown();
    await setSwitches(host, { showOnline: true });
    await connect(host);
    expect(await stateOf(guest, host)).toBe('match');
    await guestSocket.hangUp();
    expect(await stateOf(guest, host)).toBe('online');
    await join(code, guest);
    expect(await stateOf(guest, host)).toBe('match');
  });

  it('a hidden host reads null all the way through', async () => {
    const { host, guest, code, hostSocket } = await countingDown();
    await connect(host);
    expect(await stateOf(guest, host)).toBe(null);
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    expect(await stateOf(guest, host)).toBe(null);
  });
});

describe('a merged player and a challenge room', () => {
  it('a seated host who is merged into another player keeps the seat and is still the host', async () => {
    const { host, guest, code } = await challengeRoom();
    await join(code, host, { auto: false });
    const survivor = await newPlayer();
    await mergePlayers(env, survivor.playerId, host.playerId);
    expect((await roomState(code)).challenge).toEqual({ hostId: survivor.playerId, guestId: guest.playerId });
    // The host's device now belongs to the surviving player.
    const again = await join(code, host);
    expect(again.last('welcome').you.slot).toBe('p1');
    expect(Object.keys((await roomState(code)).players)).toEqual(['p1']);
  });

  it('a host merged before ever opening the room is found through the invitation and seated', async () => {
    const { host, guest, code } = await challengeRoom();
    const survivor = await newPlayer();
    await mergePlayers(env, survivor.playerId, host.playerId);
    expect((await inviteRow(code)).from_id).toBe(survivor.playerId);
    const socket = await join(code, host);
    expect(socket.last('welcome').challenge).toBe(true);
    expect((await roomState(code)).challenge).toEqual({ hostId: survivor.playerId, guestId: guest.playerId });
    // Somebody else is still refused.
    const stranger = await openRoom(code);
    stranger.hello(await newPlayer(), { auto: true });
    expect((await stranger.waitClosed()).code).toBe(4002);
    expect(await roomOf(code).endLobbyForHost(survivor.playerId)).toEqual({ ok: true });
  });
});
