import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { inviteRow, send, setSwitches } from './invite-kit.js';
import { challengeRoom, join, roomInfo } from './challenge-room-kit.js';

// The host leaves a challenge whose invitation is already settled against them. The cancel
// answers as the state machine says (409 or 410), and the room still ends, because its host left
// (docs/FRIENDS_PROTOCOL.md sections 3.8 and 7.4). Without that, the room of a challenge that a
// VISIBLE friend declined, or of one that ran out, would stay alive until its lobby timer.
const GONE = { initialized: false };
const OVER = { type: 'game_over', reason: 'abandoned', winner: null };

describe('the host leaves after the invitation was settled', () => {
  it('a visible friend said not now: 409 declined, and the room ends', async () => {
    const { host, guest, code } = await challengeRoom();
    await setSwitches(guest, { showOnline: true });
    const hostSocket = await join(code, host);
    expect((await send(guest, 'decline', code)).status).toBe(200);
    expect((await send(host, 'cancel', code)).body).toEqual({ error: 'invite_conflict', state: 'declined' });
    expect((await hostSocket.waitFor('game_over'))[0]).toEqual(OVER);
    expect(await roomInfo(code)).toEqual(GONE);
    expect((await inviteRow(code)).state).toBe('declined');
    expect((await env.DB.prepare('select count(*) as c from active_rooms where room_code = ?').bind(code).first()).c).toBe(0);
  });

  it('a hidden friend said not now: 200 canceled, and the room ends', async () => {
    const { host, guest, code } = await challengeRoom();
    expect((await send(guest, 'decline', code)).status).toBe(200);
    expect((await send(host, 'cancel', code)).body).toEqual({ state: 'canceled' });
    expect(await roomInfo(code)).toEqual(GONE);
  });

  it('the invitation ran out: 410, and the room ends', async () => {
    const { host, code } = await challengeRoom();
    await env.DB.prepare('update h2h_invites set expires_at = ? where room_code = ?').bind(Date.now() - 1000, code).run();
    const res = await send(host, 'cancel', code);
    expect(res.status).toBe(410);
    expect(res.body).toEqual({ error: 'invite_expired', state: 'expired' });
    expect(await roomInfo(code)).toEqual(GONE);
    expect((await inviteRow(code)).state).toBe('pending'); // expired is never stored
  });

  it('somebody who is not the challenger ends nothing', async () => {
    const { guest, code } = await challengeRoom();
    expect((await send(guest, 'cancel', code)).status).toBe(404);
    expect((await roomInfo(code)).initialized).toBe(true);
  });
});
