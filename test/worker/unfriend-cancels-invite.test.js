import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { call, inviteRow, recordPushes, send } from './invite-kit.js';
import { challengeRoom, join, roomInfo } from './challenge-room-kit.js';

// Removing a friend closes every open challenge between the two, whoever sent it and whoever removes. Before this the
// invitation stayed open for the rest of its 9 minutes: the ex-friend could still accept it and sit in a room that
// shows both names.
const GONE = { initialized: false };
const unfriend = (device, other) => call(device, 'DELETE', `/friends/${other.playerId}`);

describe('removing a friend', () => {
  it('the challenger removes the friend: the invitation is canceled, the room ends, the ex-friend cannot accept', async () => {
    const { host, guest, code } = await challengeRoom();
    const hostSocket = await join(code, host);
    const pushes = await recordPushes(async () => {
      expect((await unfriend(host, guest)).status).toBe(200);
    });
    expect((await inviteRow(code)).state).toBe('canceled');
    expect((await inviteRow(code)).resolved_by).toBeNull();
    expect(pushes).toContainEqual({ to: guest.playerId, type: 'invite_gone', roomCode: code, state: 'canceled' });
    expect((await hostSocket.waitFor('game_over'))[0]).toMatchObject({ type: 'game_over', reason: 'abandoned' });
    expect(await roomInfo(code)).toEqual(GONE);
    const accept = await send(guest, 'accept', code);
    expect(accept.status).toBe(409);
    expect(accept.body).toEqual({ error: 'invite_conflict', state: 'canceled' });
    expect((await call(guest, 'GET', '/friends/challenges')).body.challenges).toEqual([]);
  });

  it('the recipient removes the friend: the invitation they hold is canceled too', async () => {
    const { host, guest, code } = await challengeRoom();
    const pushes = await recordPushes(async () => {
      expect((await unfriend(guest, host)).status).toBe(200);
    });
    expect((await inviteRow(code)).state).toBe('canceled');
    // The pop-up closes on the recipient's other devices.
    expect(pushes).toContainEqual({ to: guest.playerId, type: 'invite_gone', roomCode: code, state: 'canceled' });
    expect(await roomInfo(code)).toEqual(GONE);
    expect((await send(guest, 'accept', code)).status).toBe(409);
    expect((await call(host, 'GET', '/friends/challenges')).body.outgoing).toEqual([]);
  });

  it('a challenge that was already answered is left as it is', async () => {
    const { host, guest, code } = await challengeRoom();
    expect((await send(guest, 'decline', code)).status).toBe(200);
    expect((await unfriend(host, guest)).status).toBe(200);
    expect((await inviteRow(code)).state).toBe('declined');
  });

  it('challenges with other friends stay open', async () => {
    const first = await challengeRoom();
    const other = await challengeRoom();
    expect((await unfriend(first.host, first.guest)).status).toBe(200);
    expect((await inviteRow(other.code)).state).toBe('pending');
    expect((await env.DB.prepare('select count(*) as c from friends where player_id = ?').bind(first.host.playerId).first()).c).toBe(0);
  });
});
