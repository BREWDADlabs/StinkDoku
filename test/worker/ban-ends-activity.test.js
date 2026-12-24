// C1.7: a banned player is refused at hello (room and quick match), and a ban ends what they have open.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { adminNicknameResetRoute } from '../../src/worker/admin.js';
import { openRoom, pause, roomInfo } from './challenge-room-kit.js';
import { challenge, inviteRow, pair, recordPushes } from './invite-kit.js';
import { mkDevice, newRoom, toPlaying, twoPlayers, roomState } from './break-room-kit.js';

const ban = (playerId, ip) => adminNicknameResetRoute(new Request('https://example.com/api/v1/admin/nicknames/reset', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin-token', 'cf-connecting-ip': ip },
  body: JSON.stringify({ deviceId: playerId.deviceId, ban: true }),
}), { ...env, ADMIN_TOKEN: 'test-admin-token' });

describe('C1.7 hello refuses a banned player', () => {
  it('room: error banned and close 4001, no welcome', async () => {
    const code = await newRoom();
    const a = await mkDevice();
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(a.playerId).run();
    const s = await openRoom(code);
    s.hello(a);
    const closed = await s.waitClosed();
    expect(closed.code).toBe(4001);
    expect(s.ofType('welcome')).toHaveLength(0);
    expect(s.ofType('error')[0].code).toBe('banned');
  });
  it('quick match: error banned and close 4001, never queued', async () => {
    const a = await mkDevice();
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(a.playerId).run();
    const res = await SELF.fetch('https://example.com/api/v1/h2h/quickmatch/ws', { headers: { Upgrade: 'websocket', 'cf-connecting-ip': '10.78.1.1' } });
    const ws = res.webSocket; const frames = []; let close = null;
    ws.addEventListener('message', (e) => frames.push(JSON.parse(e.data)));
    ws.addEventListener('close', (e) => { close = e.code; });
    ws.accept();
    ws.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
    await pause(200);
    expect(frames.map((f) => f.type)).toEqual(['error']);
    expect(frames[0].code).toBe('banned');
    expect(close).toBe(4001);
  });
  it('an unbanned player is still seated (welcome)', async () => {
    const code = await newRoom();
    const a = await mkDevice();
    const s = await openRoom(code);
    s.hello(a);
    await s.waitFor('welcome');
  });
});

describe('C1.7 a ban ends open invitations and rooms', () => {
  it('cancels the banned player\'s invitations through the normal path: invite_gone to the recipient, lobby ended', async () => {
    const { challenger, recipient } = await pair();
    const made = await challenge(challenger, recipient);
    const code = made.body.roomCode;
    const pushes = await recordPushes(async () => {
      const res = await ban(challenger, '10.7.9.1');
      expect(res.status).toBe(200);
    });
    expect((await inviteRow(code)).state).toBe('canceled');
    expect(pushes).toContainEqual(expect.objectContaining({ to: recipient.playerId, type: 'invite_gone', roomCode: code, state: 'canceled' }));
    expect((await roomInfo(code)).initialized).toBe(false);
  });
  it('cancels invitations sent TO the banned player too', async () => {
    const { challenger, recipient } = await pair();
    const code = (await challenge(challenger, recipient)).body.roomCode;
    await ban(recipient, '10.7.9.2');
    expect((await inviteRow(code)).state).toBe('canceled');
  });
  it('ends the room a banned player is playing in: the opponent is told and wins', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ban(ctx.b, '10.7.9.3');
    const over = await ctx.sa.waitFor('game_over');
    expect(over[0].winner).toBe('p1');
    expect((await roomState(ctx.code)).phase).toBe('finished');
  });
});
