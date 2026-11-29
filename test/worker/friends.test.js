import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { FRIEND_CODE_RE } from '../../src/worker/friendcode.js';
import { MAX_FRIENDS, addFriendRoute, friendsListRoute } from '../../src/worker/friends.js';

const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice(nickname) {
  // A fresh client IP per call keeps RL_REGISTER (5/min per IP) from tripping.
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.9.0.${clientIp}` },
    body: JSON.stringify(nickname == null ? {} : { nickname }),
  });
  return res.json();
}

const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });

async function getFriends(device) {
  const res = await SELF.fetch(`${BASE}/friends`, { headers: auth(device) });
  return { status: res.status, body: await res.json() };
}

async function addFriend(device, code) {
  const res = await SELF.fetch(`${BASE}/friends`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth(device) },
    body: JSON.stringify({ code }),
  });
  return { status: res.status, body: await res.json() };
}

async function removeFriend(device, friendId) {
  const res = await SELF.fetch(`${BASE}/friends/${friendId}`, {
    method: 'DELETE',
    headers: auth(device),
  });
  return { status: res.status, body: await res.json() };
}

// An add by code is a request; the other player accepting it makes the friendship.
async function befriend(a, b) {
  const added = await addFriend(a, await codeOf(b));
  const res = await SELF.fetch(`${BASE}/friends/requests/${await playerIdOf(a)}/accept`, { method: 'POST', headers: auth(b) });
  return { added, accepted: { status: res.status, body: await res.json() } };
}

// Gives a device a code without going through the add flow.
async function codeOf(device) {
  const { body } = await getFriends(device);
  return body.friendCode;
}

// The shared identity behind a device (friends, results and h2h are player-keyed).
async function playerIdOf(device) {
  const row = await env.DB.prepare('select player_id from devices where id = ?').bind(device.deviceId).first();
  return row.player_id;
}

describe('friend codes', () => {
  it('GET /friends assigns a fresh 6-char code and starts with no friends', async () => {
    const device = await newDevice();
    const { status, body } = await getFriends(device);
    expect(status).toBe(200);
    expect(body.friendCode).toMatch(FRIEND_CODE_RE);
    expect(body.friends).toEqual([]);
    expect(body.pendingChallenges).toBe(0);
  });

  it('keeps the same code on later calls (lazy assignment is idempotent)', async () => {
    const device = await newDevice();
    const first = await codeOf(device);
    const second = await codeOf(device);
    expect(second).toBe(first);
  });

  it('never reuses a code across devices', async () => {
    const codes = new Set();
    for (let i = 0; i < 8; i++) codes.add(await codeOf(await newDevice()));
    expect(codes.size).toBe(8);
  });

  it('POST /friends/code/rotate issues a new code and keeps friendships', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await befriend(a, b);
    const before = await codeOf(a);

    const rotated = await SELF.fetch(`${BASE}/friends/code/rotate`, { method: 'POST', headers: auth(a) });
    expect(rotated.status).toBe(200);
    const { friendCode } = await rotated.json();
    expect(friendCode).toMatch(FRIEND_CODE_RE);
    expect(friendCode).not.toBe(before);
    expect(await codeOf(a)).toBe(friendCode);
    expect((await getFriends(a)).body.friends).toHaveLength(1);
  });

  it('requires auth', async () => {
    const res = await SELF.fetch(`${BASE}/friends`);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('bad_auth');
  });
});

describe('adding and removing friends by code', () => {
  it('adds mutually once the request is accepted: both players see each other', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const { added, accepted } = await befriend(a, b);
    expect(added.status).toBe(200);
    expect(added.body.requested).toBe(true);
    expect(added.body.friend.nickname).toBe(b.nickname);
    expect(accepted.body.added).toBe(true);

    const aList = (await getFriends(a)).body.friends;
    const bList = (await getFriends(b)).body.friends;
    expect(aList.map((f) => f.nickname)).toEqual([b.nickname]);
    expect(bList.map((f) => f.nickname)).toEqual([a.nickname]);
    expect(aList[0].source).toBe('code');
    expect(aList[0].vsMe).toEqual({ wins: 0, losses: 0 });
    expect(aList[0].playedToday).toBe(false);
  });

  it('accepts a lowercase / spaced / dashed code', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const code = await codeOf(b);
    const messy = `${code.slice(0, 3).toLowerCase()}-${code.slice(3).toLowerCase()}`;
    expect((await addFriend(a, messy)).status).toBe(200);
  });

  it('rejects a malformed code with 400 and an unknown one with 404', async () => {
    const a = await newDevice();
    const bad = await addFriend(a, 'nope!');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('bad_code');

    const missing = await addFriend(a, 'ZZZZZZ');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('no_code');
  });

  it('rejects adding yourself, and a duplicate add', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const self = await addFriend(a, await codeOf(a));
    expect(self.body.error).toBe('self_code');

    await befriend(a, b);
    const again = await addFriend(a, await codeOf(b));
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('already_friends');
  });

  it('hides banned devices behind no_code', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const code = await codeOf(b);
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(await playerIdOf(b)).run();
    const res = await addFriend(a, code);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('no_code');
  });

  it('DELETE /friends/:id removes both directions', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await befriend(a, b);
    const friendId = (await getFriends(a)).body.friends[0].id;

    const removed = await removeFriend(a, friendId);
    expect(removed.status).toBe(200);
    expect((await getFriends(a)).body.friends).toEqual([]);
    expect((await getFriends(b)).body.friends).toEqual([]);
  });

  it('rejects a malformed friend id', async () => {
    const a = await newDevice();
    const res = await removeFriend(a, 'not-a-uuid');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('bad_friend');
  });

  it('enforces the 100-friend cap on both sides', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const code = await codeOf(b);

    // Real player rows are required because friends.friend_id is a foreign key.
    async function fill(playerId, prefix) {
      const statements = [];
      for (let i = 0; i < MAX_FRIENDS; i++) {
        const friendId = `${prefix}-player-${i}`;
        statements.push(
          env.DB.prepare('insert into players (id, nickname, created_at) values (?, ?, 1)')
            .bind(friendId, `Filler ${prefix} ${i}`),
          env.DB.prepare(
            'insert into devices (id, key_hash, player_id, created_at, last_seen_at) values (?, ?, ?, 1, 1)'
          ).bind(`${prefix}-dev-${i}`, 'filler-hash', friendId),
          env.DB.prepare(
            "insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)"
          ).bind(playerId, friendId)
        );
      }
      await env.DB.batch(statements);
    }

    await fill(await playerIdOf(a), 'aaa');
    const mineFull = await addFriend(a, code);
    expect(mineFull.status).toBe(409);
    expect(mineFull.body.error).toBe('too_many_friends');

    // Empty A's list and fill B's instead.
    await env.DB.prepare('delete from friends where player_id = ?').bind(await playerIdOf(a)).run();
    await fill(await playerIdOf(b), 'bbb');
    const theirsFull = await addFriend(a, code);
    expect(theirsFull.status).toBe(409);
    expect(theirsFull.body.error).toBe('friend_list_full');
  });

  it('returns 429 when the RL_FRIENDS rate limit denies', async () => {
    const a = await newDevice();
    const denying = { RL_FRIENDS: { limit: async () => ({ success: false }) } };
    const request = new Request(`${BASE}/friends`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(a) },
      body: JSON.stringify({ code: 'ZZZZZZ' }),
    });
    const res = await addFriendRoute(request, { ...env, ...denying });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('rate_limited');
  });
});

describe('friends leaderboard scope', () => {
  async function addResult(device, date, elapsedMs) {
    await env.DB.prepare(
      'insert into daily_results (player_id, date, elapsed_ms, hints, mistakes, submitted_at) values (?, ?, ?, 0, 0, 1)'
    )
      .bind(await playerIdOf(device), date, elapsedMs)
      .run();
  }

  it('includes me and my friends but not strangers', async () => {
    const date = '2026-07-01';
    // Preset nicknames, because custom ones are capped at 16 characters.
    const me = await newDevice();
    const friend = await newDevice();
    const stranger = await newDevice();
    await befriend(me, friend);
    for (const [device, ms] of [[me, 50000], [friend, 40000], [stranger, 10000]]) {
      await addResult(device, date, ms);
    }

    const mine = await SELF.fetch(`${BASE}/daily/leaderboard?date=${date}&scope=friends`, {
      headers: auth(me),
    });
    const body = await mine.json();
    expect(body.scope).toBe('friends');
    expect(body.entries.map((e) => e.nickname)).toEqual([friend.nickname, me.nickname]);
    expect(body.total).toBe(2);
    expect(body.me).toMatchObject({ rank: 2, elapsedMs: 50000, penaltyMs: 0, adjustedMs: 50000 });

    // The global board is unchanged and still shows everyone.
    const global = await (await SELF.fetch(`${BASE}/daily/leaderboard?date=${date}`)).json();
    expect(global.scope).toBe('global');
    expect(global.total).toBe(3);
  });

  it('requires auth for scope=friends', async () => {
    const res = await SELF.fetch(`${BASE}/daily/leaderboard?scope=friends`);
    expect(res.status).toBe(401);
  });

  it('defaults to the global scope for an unknown value', async () => {
    const res = await SELF.fetch(`${BASE}/daily/leaderboard?scope=wat`);
    expect((await res.json()).scope).toBe('global');
  });

  it('friendsListRoute is callable directly', async () => {
    const device = await newDevice();
    const res = await friendsListRoute(new Request(`${BASE}/friends`, { headers: auth(device) }), env);
    expect(res.status).toBe(200);
    expect((await res.json()).friendCode).toMatch(FRIEND_CODE_RE);
  });
});
