import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { ROOM_CODE_RE } from '../../src/worker/rooms.js';
import { INVITE_KEEP_MS, INVITE_TTL_MS } from '../../src/worker/invites.js';
import { createChallengeRoute } from '../../src/worker/challenges.js';
import { mergePlayers } from '../../src/worker/link.js';
import { BASE, befriend, call, challenge, inviteRow, listOf, newPlayer, pair, recordPushes, secondDevice, send, storeInvite } from './invite-kit.js';

// POST /h2h/challenge (docs/FRIENDS_PROTOCOL.md section 3.5) and what follows from it.
const roomInfo = (code) => env.ROOM.get(env.ROOM.idFromName(code)).info();
const invitesFrom = async (player) => (await env.DB.prepare('select room_code, to_id, state, resolved_by from h2h_invites where from_id = ? order by created_at, room_code').bind(player.playerId).all()).results;

describe('creating a challenge', () => {
  it('stores a pending invitation that lives nine minutes, in a real lobby', async () => {
    const { challenger, recipient } = await pair();
    const res = await challenge(challenger, recipient);
    expect(res.status).toBe(200);
    expect(res.body.roomCode).toMatch(ROOM_CODE_RE);
    const row = await inviteRow(res.body.roomCode);
    expect(row).toMatchObject({ from_id: challenger.playerId, to_id: recipient.playerId, n: 6, state: 'pending', resolved_by: null, shown_at: null, consumed_at: null });
    expect(row.expires_at - row.created_at).toBe(INVITE_TTL_MS);
    expect(INVITE_TTL_MS).toBe(540_000);
    expect(await roomInfo(res.body.roomCode)).toMatchObject({ initialized: true, phase: 'lobby' });
  });

  it('asked again, by any device of the challenger, answers the same room and makes nothing new', async () => {
    const { challenger, recipient } = await pair();
    const first = await challenge(challenger, recipient);
    const again = await challenge(challenger, recipient, 7);
    const other = await challenge(await secondDevice(challenger), recipient);
    expect(again.text).toBe(first.text);
    expect(other.text).toBe(first.text);
    expect(await invitesFrom(challenger)).toHaveLength(1);
  });

  it('a challenge to another friend cancels the open one, by nobody', async () => {
    const { challenger, recipient } = await pair();
    const third = await newPlayer();
    await befriend(challenger, third);
    const first = (await challenge(challenger, recipient)).body.roomCode;
    const second = (await challenge(challenger, third)).body.roomCode;
    expect(second).not.toBe(first);
    expect(await invitesFrom(challenger)).toEqual([
      { room_code: first, to_id: recipient.playerId, state: 'canceled', resolved_by: null },
      { room_code: second, to_id: third.playerId, state: 'pending', resolved_by: null },
    ]);
    expect((await listOf(recipient)).body.challenges).toEqual([]);
    // The challenger did not tap cancel, so their own cancel of the old code is told it was already closed.
    const late = await send(challenger, 'cancel', first);
    expect(late.status).toBe(409);
    expect(late.body).toEqual({ error: 'invite_conflict', state: 'canceled' });
  });

  it('an invitation that ran out does not block a new one to the same friend', async () => {
    const { challenger, recipient } = await pair();
    const old = await storeInvite({ challenger, recipient, expired: true });
    const res = await challenge(challenger, recipient);
    expect(res.status).toBe(200);
    expect(res.body.roomCode).not.toBe(old);
    expect((await inviteRow(old)).state).toBe('canceled');
  });
});

describe('old invitation rows', () => {
  it('are removed ten minutes after they ran out, whatever their state; such a code is then unknown', async () => {
    const { challenger, recipient } = await pair();
    const third = await newPlayer();
    await befriend(challenger, third);
    const gone = await storeInvite({ challenger: third, recipient, state: 'declined', resolvedBy: recipient.playerId });
    const kept = await storeInvite({ challenger: recipient, recipient: third, state: 'declined', resolvedBy: third.playerId });
    const now = Date.now();
    await env.DB.prepare('update h2h_invites set expires_at = ? where room_code = ?').bind(now - INVITE_KEEP_MS - 1000, gone).run();
    await env.DB.prepare('update h2h_invites set expires_at = ? where room_code = ?').bind(now - INVITE_KEEP_MS + 60_000, kept).run();
    await challenge(challenger, recipient);
    expect(await inviteRow(gone)).toBeNull();
    expect((await inviteRow(kept)).state).toBe('declined');
    expect((await send(recipient, 'decline', gone)).status).toBe(404);
  });
});

describe('who may challenge whom', () => {
  it('not friends: 403 not_friends, and nothing is stored', async () => {
    const [a, stranger] = [await newPlayer(), await newPlayer()];
    const res = await challenge(a, stranger);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'not_friends' });
    expect(await invitesFrom(a)).toEqual([]);
  });

  it('unsigned, malformed and unknown codes are refused', async () => {
    expect((await call(null, 'POST', '/h2h/challenge', {})).status).toBe(401);
    for (const event of ['accept', 'decline', 'defer', 'shown', 'cancel']) {
      expect((await send(null, event, 'ABCDEF')).status, event).toBe(401);
    }
    const someone = await newPlayer();
    for (const code of ['nope', 'abcdef', 'ABCDE1', 'ZZZZZZ']) {
      const res = await send(someone, 'accept', code);
      expect(res.status, code).toBe(404);
      expect(res.body, code).toEqual({ error: 'no_challenge' });
    }
    expect((await call(someone, 'POST', '/friends/challenges/ZZZZZZ/explode')).status).toBe(404);
  });

  it('a D1 daily limit error answers 503 friends_resting', async () => {
    const { challenger, recipient } = await pair();
    const limit = "D1_ERROR: Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.";
    const resting = { ...env, DB: { prepare: (sql) => env.DB.prepare(sql), batch: async () => { throw new Error(limit); } } };
    const request = new Request(`${BASE}/h2h/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Device ${challenger.deviceId}.${challenger.deviceKey}` },
      body: JSON.stringify({ friendId: recipient.playerId }),
    });
    const res = await createChallengeRoute(request, resting, { waitUntil() {} });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'friends_resting' });
  });
});

describe('crossing invitations', () => {
  it('challenging a friend whose invitation to me is open joins their room instead', async () => {
    const { challenger, recipient } = await pair();
    const theirs = (await challenge(challenger, recipient)).body.roomCode;
    const pushes = await recordPushes(async () => {
      const mine = await challenge(recipient, challenger);
      expect(mine.status).toBe(200);
      expect(mine.body).toEqual({ roomCode: theirs });
    });
    expect(await inviteRow(theirs)).toMatchObject({ state: 'accepted', resolved_by: recipient.playerId });
    expect(await invitesFrom(recipient)).toEqual([]);
    expect(pushes).toContainEqual({ to: challenger.playerId, type: 'invite_status', roomCode: theirs, status: 'accepted' });
  });

  it('a crossing invitation that already ran out is not joined', async () => {
    const { challenger, recipient } = await pair();
    const old = await storeInvite({ challenger, recipient, expired: true });
    const mine = await challenge(recipient, challenger);
    expect(mine.body.roomCode).not.toBe(old);
    expect((await inviteRow(old)).state).toBe('pending');
  });
});

describe('accept and the room', () => {
  it('accept after the room left its lobby is 410; the invitation stays accepted and a retry is 200', async () => {
    const { challenger, recipient } = await pair();
    const code = await storeInvite({ challenger, recipient });
    await runInDurableObject(env.ROOM.get(env.ROOM.idFromName(code)), async (room) => {
      const state = await room.ctx.storage.get('state');
      await room.ctx.storage.put('state', { ...state, phase: 'playing' });
    });
    const first = await send(recipient, 'accept', code);
    expect(first.status).toBe(410);
    expect(first.body).toEqual({ error: 'invite_expired', state: 'expired' });
    expect((await inviteRow(code)).state).toBe('accepted');
    expect((await send(recipient, 'accept', code)).body).toEqual({ state: 'accepted', roomCode: code, n: 6 });
  });

  it('cancel ends the lobby the challenger is waiting in, and leaves a running match alone', async () => {
    const { challenger, recipient } = await pair();
    const socket = { send() {}, close() {}, serializeAttachment() {}, deserializeAttachment: () => ({ slot: null, deviceId: null }) };
    const hello = JSON.stringify({ type: 'hello', deviceId: challenger.deviceId, deviceKey: challenger.deviceKey });
    const waiting = (await challenge(challenger, recipient)).body.roomCode;
    await runInDurableObject(env.ROOM.get(env.ROOM.idFromName(waiting)), (room) => room.webSocketMessage(socket, hello));
    expect((await send(challenger, 'cancel', waiting)).body).toEqual({ state: 'canceled' });
    expect(await roomInfo(waiting)).toEqual({ initialized: false });

    const playing = (await challenge(challenger, recipient)).body.roomCode;
    const stub = env.ROOM.get(env.ROOM.idFromName(playing));
    await runInDurableObject(stub, (room) => room.webSocketMessage(socket, hello));
    await send(recipient, 'accept', playing);
    await runInDurableObject(stub, async (room) => {
      const state = await room.ctx.storage.get('state');
      await room.ctx.storage.put('state', { ...state, phase: 'playing' });
    });
    expect((await send(challenger, 'cancel', playing)).status).toBe(409);
    expect((await roomInfo(playing)).phase).toBe('playing');

    // Accepted a moment before the host left, the room still a lobby: the cancel lost, but the room is ended.
    const joining = (await challenge(challenger, recipient)).body.roomCode;
    await runInDurableObject(env.ROOM.get(env.ROOM.idFromName(joining)), (room) => room.webSocketMessage(socket, hello));
    await send(recipient, 'accept', joining);
    expect((await send(challenger, 'cancel', joining)).body).toEqual({ error: 'invite_conflict', state: 'accepted' });
    expect(await roomInfo(joining)).toEqual({ initialized: false });
  });
});

describe('an invitation and a player merge', () => {
  it('the player who resolved it is still recognized after being merged into another player', async () => {
    const { challenger, recipient } = await pair();
    const survivor = await newPlayer();
    const code = await storeInvite({ challenger, recipient });
    expect((await send(recipient, 'decline', code)).status).toBe(200);
    await mergePlayers(env, survivor.playerId, recipient.playerId);
    expect(await inviteRow(code)).toMatchObject({ to_id: survivor.playerId, resolved_by: survivor.playerId, state: 'declined' });
    // The recipient's device now belongs to the surviving player; asking again is a retry, not a lost race.
    const again = await send(recipient, 'decline', code);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ state: 'declined' });
  });
});
