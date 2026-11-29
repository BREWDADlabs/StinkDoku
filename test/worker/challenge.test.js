import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { ROOM_CODE_RE } from '../../src/worker/rooms.js';
import { CHALLENGE_TTL_MS, createChallengeRoute } from '../../src/worker/challenges.js';

const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice() {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.7.0.${clientIp}` },
    body: JSON.stringify({}),
  });
  return res.json();
}

const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });

async function getFriends(device) {
  const res = await SELF.fetch(`${BASE}/friends`, { headers: auth(device) });
  return res.json();
}

// `device` asks `other` by code and `other` accepts.
async function addFriend(device, other) {
  await SELF.fetch(`${BASE}/friends`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth(device) },
    body: JSON.stringify({ code: (await getFriends(other)).friendCode }),
  });
  const asker = await env.DB.prepare('select player_id from devices where id = ?').bind(device.deviceId).first();
  await SELF.fetch(`${BASE}/friends/requests/${asker.player_id}/accept`, { method: 'POST', headers: auth(other) });
}

async function challenge(device, friendId, n) {
  const res = await SELF.fetch(`${BASE}/h2h/challenge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth(device) },
    body: JSON.stringify(n === undefined ? { friendId } : { friendId, n }),
  });
  return { status: res.status, body: await res.json() };
}

async function challengesOf(device) {
  const res = await SELF.fetch(`${BASE}/friends/challenges`, { headers: auth(device) });
  return { status: res.status, body: await res.json() };
}

async function dismiss(device, code) {
  const res = await SELF.fetch(`${BASE}/friends/challenges/${code}`, {
    method: 'DELETE',
    headers: auth(device),
  });
  return { status: res.status, body: await res.json() };
}

// Two devices that are friends, plus the friend's device id as seen by the other.
async function pair() {
  const a = await newDevice();
  const b = await newDevice();
  await addFriend(a, b);
  const friendId = (await getFriends(a)).friends[0].id;
  return { a, b, friendId };
}

describe('challenging a friend', () => {
  it('requires auth and rejects a malformed friend id', async () => {
    const unauth = await SELF.fetch(`${BASE}/h2h/challenge`, { method: 'POST' });
    expect(unauth.status).toBe(401);

    const { a } = await pair();
    const bad = await challenge(a, 'not-a-uuid');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('bad_friend');
  });

  it('refuses to challenge somebody who is not a friend', async () => {
    const a = await newDevice();
    const stranger = await newDevice();
    const res = await challenge(a, stranger.deviceId);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('not_friends');
  });

  it('creates a real room and delivers the invite to the friend only', async () => {
    const { a, b, friendId } = await pair();
    const created = await challenge(a, friendId);
    expect(created.status).toBe(200);
    expect(created.body.roomCode).toMatch(ROOM_CODE_RE);

    const theirs = await challengesOf(b);
    expect(theirs.status).toBe(200);
    expect(theirs.body.challenges).toHaveLength(1);
    expect(theirs.body.challenges[0]).toMatchObject({
      roomCode: created.body.roomCode,
      n: 6,
      fromNickname: a.nickname,
    });
    expect(theirs.body.challenges[0].expiresAt - theirs.body.challenges[0].createdAt).toBe(
      CHALLENGE_TTL_MS
    );

    // The challenger is not challenged by their own invite…
    expect((await challengesOf(a)).body.challenges).toEqual([]);
    // …but the friend does see it counted in the friends payload.
    expect((await getFriends(b)).pendingChallenges).toBe(1);
  });

  it('honors the board-size argument and defaults to 6', async () => {
    const { a, friendId } = await pair();
    expect((await challenge(a, friendId, 7)).body.roomCode).toMatch(ROOM_CODE_RE);
    const seven = await env.DB.prepare('select n from h2h_invites order by created_at desc limit 1').first();
    expect(seven.n).toBe(7);

    const { a: c, friendId: friendId2 } = await pair();
    await challenge(c, friendId2, 99);
    const fallback = await env.DB.prepare('select n from h2h_invites order by created_at desc limit 1').first();
    expect(fallback.n).toBe(6);
  });

  it('only the invited friend can dismiss, and the code must look real', async () => {
    const { a, b, friendId } = await pair();
    const { roomCode } = (await challenge(a, friendId)).body;

    const wrongPerson = await dismiss(a, roomCode);
    expect(wrongPerson.status).toBe(404);
    expect((await challengesOf(b)).body.challenges).toHaveLength(1);

    const malformed = await dismiss(b, 'nope');
    expect(malformed.status).toBe(404);
    expect(malformed.body.error).toBe('no_challenge');
  });

  it('hides expired invites', async () => {
    const { a, b, friendId } = await pair();
    const { roomCode } = (await challenge(a, friendId)).body;
    await env.DB.prepare('update h2h_invites set expires_at = ? where room_code = ?')
      .bind(Date.now() - 1000, roomCode)
      .run();

    expect((await challengesOf(b)).body.challenges).toEqual([]);
    expect((await getFriends(b)).pendingChallenges).toBe(0);
  });

  it('returns 429 when the RL_CHALLENGE rate limit denies', async () => {
    const { a, friendId } = await pair();
    const denying = { RL_CHALLENGE: { limit: async () => ({ success: false }) } };
    const request = new Request(`${BASE}/h2h/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(a) },
      body: JSON.stringify({ friendId }),
    });
    const res = await createChallengeRoute(request, { ...env, ...denying });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('rate_limited');
  });
});

// The released v106 app calls this DELETE when it joins a challenge, so it is "accept" (docs/FRIENDS_PROTOCOL.md section 3.9).
describe('the old dismiss call (a v106 client joining a challenge)', () => {
  it('the old dismiss call accepts the invite, and a repeat gets the same answer', async () => {
    const { a, b, friendId } = await pair();
    const { roomCode } = (await challenge(a, friendId)).body;

    const first = await dismiss(b, roomCode);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ dismissed: true, state: 'accepted', roomCode });
    expect((await challengesOf(b)).body.challenges).toEqual([]);
    expect((await getFriends(b)).pendingChallenges).toBe(0);
    const row = await env.DB.prepare('select state, consumed_at from h2h_invites where room_code = ?').bind(roomCode).first();
    expect(row.state).toBe('accepted');
    expect(row.consumed_at).toBeGreaterThan(0);

    const second = await dismiss(b, roomCode);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
  });

  it('a v106-style client can still see, join and play a challenge', async () => {
    const { a, b, friendId } = await pair();
    const { roomCode } = (await challenge(a, friendId)).body;
    // What that client reads from the list: roomCode, fromNickname and n.
    const [invite] = (await challengesOf(b)).body.challenges;
    expect(invite).toMatchObject({ roomCode, fromNickname: a.nickname, n: 6 });
    expect((await dismiss(b, invite.roomCode)).status).toBe(200);
    // The room it then opens is the challenger's lobby, and both of them fit in it.
    const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
    expect(await stub.info()).toMatchObject({ initialized: true, phase: 'lobby' });
    const socket = () => ({ send() {}, close() {}, serializeAttachment() {}, deserializeAttachment: () => ({ slot: null, deviceId: null }) });
    for (const device of [a, b]) {
      await runInDurableObject(stub, (room) => room.webSocketMessage(socket(), JSON.stringify({ type: 'hello', deviceId: device.deviceId, deviceKey: device.deviceKey })));
    }
    const state = await runInDurableObject(stub, (room) => room.ctx.storage.get('state'));
    expect(Object.keys(state.players).sort()).toEqual(['p1', 'p2']);
  });

  it('the old dismiss call only knows 200 and 404: a canceled or run-out invite is 404', async () => {
    const { a, b, friendId } = await pair();
    const canceled = (await challenge(a, friendId)).body.roomCode;
    await SELF.fetch(`${BASE}/h2h/challenge/${canceled}`, { method: 'DELETE', headers: auth(a) });
    const afterCancel = await dismiss(b, canceled);
    expect(afterCancel.status).toBe(404);
    expect(afterCancel.body).toEqual({ error: 'no_challenge' });

    const late = (await challenge(a, friendId)).body.roomCode;
    await env.DB.prepare('update h2h_invites set expires_at = ? where room_code = ?').bind(Date.now() - 1000, late).run();
    const afterExpiry = await dismiss(b, late);
    expect(afterExpiry.status).toBe(404);
    expect(afterExpiry.body).toEqual({ error: 'no_challenge' });
  });
});
