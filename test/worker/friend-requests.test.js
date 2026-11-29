import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { gcIdentityHash } from '../../src/worker/gamecenter.js';
import { claimPlatformIdentity } from '../../src/worker/identity.js';
import { mergePlayers } from '../../src/worker/link.js';
import { publicNickname } from '../../src/worker/nickname.js';
import { visibleTo } from '../../src/worker/visibility.js';

// A friend add is a request: the other player accepts or declines it. Only an accepted request makes a friendship,
// and only a friendship gives either player anything of the other (state, streak, challenges).
const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice(nickname) {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.12.0.${clientIp}` },
    body: JSON.stringify(nickname == null ? {} : { nickname }),
  });
  return res.json();
}

const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });
const call = async (device, method, path, body) => {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...auth(device) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
};
const list = async (device) => (await call(device, 'GET', '/friends')).body;
const add = async (device, other) => call(device, 'POST', '/friends', { code: (await list(other)).friendCode });
const accept = (device, fromId) => call(device, 'POST', `/friends/requests/${fromId}/accept`);
const decline = (device, fromId) => call(device, 'POST', `/friends/requests/${fromId}/decline`);
const remove = (device, id) => call(device, 'DELETE', `/friends/${id}`);
const playerIdOf = async (device) => (await env.DB.prepare('select player_id from devices where id = ?').bind(device.deviceId).first()).player_id;
const friendIds = async (device) => (await list(device)).friends.map((f) => f.id);
const requestRows = async (a, b) =>
  (await env.DB.prepare('select count(*) as c from friend_requests where (from_id = ? and to_id = ?) or (from_id = ? and to_id = ?)')
    .bind(a, b, b, a).first()).c;

describe('adding by code sends a request', () => {
  it('does not befriend: the other player sees the request, and nobody sees a friend yet', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const res = await add(a, b);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ requested: true, friend: { nickname: b.nickname } });
    expect(await friendIds(a)).toEqual([]);
    expect(await friendIds(b)).toEqual([]);
    expect((await list(b)).requests).toEqual([{ id: await playerIdOf(a), nickname: a.nickname }]);
    expect((await list(a)).requests).toEqual([]);
  });

  it('is idempotent, and refuses yourself', async () => {
    const a = await newDevice();
    const b = await newDevice();
    expect((await add(a, b)).status).toBe(200);
    expect((await add(a, b)).body.requested).toBe(true);
    expect(await requestRows(await playerIdOf(a), await playerIdOf(b))).toBe(1);
    const self = await add(a, a);
    expect(self.status).toBe(409);
    expect(self.body.error).toBe('self_code');
  });

  it('befriends when the other player already asked: both sides want it', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    const res = await add(b, a);
    expect(res.body).toEqual({ added: true, friend: { id: await playerIdOf(a), nickname: a.nickname } });
    expect(await friendIds(a)).toEqual([await playerIdOf(b)]);
    expect(await requestRows(await playerIdOf(a), await playerIdOf(b))).toBe(0);
  });
});

describe('accept and decline', () => {
  it('accept makes the friendship both ways and uses the request up', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    const res = await accept(b, await playerIdOf(a));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ added: true, friend: { id: await playerIdOf(a), nickname: a.nickname } });
    expect(await friendIds(a)).toEqual([await playerIdOf(b)]);
    expect(await friendIds(b)).toEqual([await playerIdOf(a)]);
    expect((await list(b)).requests).toEqual([]);
    expect((await accept(b, await playerIdOf(a))).status).toBe(404);
  });

  it('only the player asked can accept', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    expect((await accept(a, await playerIdOf(b))).status).toBe(404);
    expect(await friendIds(a)).toEqual([]);
  });

  it('decline removes the request and makes no friendship; a new request can come later', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    const res = await decline(b, await playerIdOf(a));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ declined: true });
    expect((await list(b)).requests).toEqual([]);
    expect(await friendIds(a)).toEqual([]);
    expect(await friendIds(b)).toEqual([]);
    expect((await decline(b, await playerIdOf(a))).status).toBe(200);
    expect((await add(a, b)).body.requested).toBe(true);
  });

  it('refuses a malformed id', async () => {
    const a = await newDevice();
    expect((await accept(a, 'not-an-id')).status).toBe(400);
    expect((await decline(a, 'not-an-id')).status).toBe(400);
  });
});

describe('a removed friend stays removed', () => {
  it('adding back by code after a remove sends a request instead of befriending', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    await accept(b, await playerIdOf(a));
    await remove(a, await playerIdOf(b));
    expect(await friendIds(a)).toEqual([]);

    // Either side adding again is only a request now.
    expect((await add(b, a)).body).toMatchObject({ requested: true });
    expect(await friendIds(a)).toEqual([]);
    expect(await friendIds(b)).toEqual([]);
    expect((await list(a)).requests.map((r) => r.id)).toEqual([await playerIdOf(b)]);

    // Only accepting the new request brings the friendship back.
    await accept(a, await playerIdOf(b));
    expect(await friendIds(b)).toEqual([await playerIdOf(a)]);
  });

  it('a remove also drops open requests both ways', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    await remove(b, await playerIdOf(a));
    expect(await requestRows(await playerIdOf(a), await playerIdOf(b))).toBe(0);
  });
});

describe('platform friends are requests too', () => {
  const sync = (device, body) => call(device, 'POST', '/friends/platform', body);

  it('a platform match sends a request, never a friendship, however often both sides sync', async () => {
    const a = await newDevice();
    const b = await newDevice();
    // Only a Game Center account the server verified is matched; A's is, B's is not (yet).
    const aHash = await gcIdentityHash(`pa-${clientIp}`);
    await claimPlatformIdentity(env, { id: a.deviceId, player_id: await playerIdOf(a) }, aHash);
    const bHash = await gcIdentityHash(`pb-${clientIp}`);
    await sync(a, { platform: 'ios', selfHash: aHash, friendHashes: [bHash] });
    const second = await sync(b, { platform: 'ios', selfHash: bHash, friendHashes: [aHash] });
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ linked: 0, requested: 1 });
    await sync(a, { platform: 'ios', selfHash: aHash, friendHashes: [bHash] });
    await sync(b, { platform: 'ios', selfHash: bHash, friendHashes: [aHash] });
    expect(await friendIds(a)).toEqual([]);
    expect(await friendIds(b)).toEqual([]);
    expect(await requestRows(await playerIdOf(a), await playerIdOf(b))).toBe(1);
    expect((await list(a)).requests.map((r) => r.id)).toEqual([await playerIdOf(b)]);

    await accept(a, await playerIdOf(b));
    const edge = await env.DB.prepare('select source from friends where player_id = ? and friend_id = ?').bind(await playerIdOf(a), await playerIdOf(b)).first();
    expect(edge.source).toBe('platform');
  });

  it('does not ask a player who is already a friend', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    await accept(b, await playerIdOf(a));
    const aHash = await gcIdentityHash(`qa-${clientIp}`);
    const bHash = await gcIdentityHash(`qb-${clientIp}`);
    await claimPlatformIdentity(env, { id: a.deviceId, player_id: await playerIdOf(a) }, aHash);
    await claimPlatformIdentity(env, { id: b.deviceId, player_id: await playerIdOf(b) }, bHash);
    expect((await sync(a, { platform: 'ios', selfHash: aHash, friendHashes: [bHash] })).body).toEqual({ linked: 0, requested: 0 });
    expect((await sync(b, { platform: 'ios', selfHash: bHash, friendHashes: [aHash] })).body).toEqual({ linked: 0, requested: 0 });
  });
});

describe('privacy of a pending request', () => {
  it('a pending request shows nothing of the other player: no list entry, no state, no challenge', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    await call(b, 'PUT', '/device/privacy', { showOnline: true });
    await env.DB.prepare('insert into presence (player_id, lease_until) values (?, ?)').bind(await playerIdOf(b), Date.now() + 600_000).run();
    expect(await visibleTo(env, await playerIdOf(a), await playerIdOf(b))).toBe(false);
    expect((await list(a)).friends).toEqual([]);
    const challenged = await call(a, 'POST', '/h2h/challenge', { friendId: await playerIdOf(b) });
    expect(challenged.status).toBe(403);
  });

  it('a request shows only the public name, never a typed one, and nothing else', async () => {
    const a = await newDevice();
    const b = await newDevice();
    // A typed name as an older server stored it.
    await env.DB.prepare("update players set nickname = 'Dragon Fan 99' where id = ?").bind(await playerIdOf(a)).run();
    await add(a, b);
    const [request] = (await list(b)).requests;
    expect(Object.keys(request).sort()).toEqual(['id', 'nickname']);
    expect(request.nickname).toBe(publicNickname(await playerIdOf(a), 'Dragon Fan 99'));
    expect(request.nickname).not.toBe('Dragon Fan 99');
    // Once b says yes they are friends, and b sees a's own name like any friend's.
    expect((await accept(b, await playerIdOf(a))).body.friend.nickname).toBe('Dragon Fan 99');
  });

  it('a banned player\'s request is hidden and cannot be accepted', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(await playerIdOf(a)).run();
    expect((await list(b)).requests).toEqual([]);
    expect((await accept(b, await playerIdOf(a))).status).toBe(404);
  });
});

describe('apps released before requests (build 49 and the v106 page)', () => {
  // Both read only `friend.nickname` from a 200 and toast "{nickname} added!" (app/src/game/friendsActions.ts and
  // test/legacy/index.html before this change); neither shows a message the server sends, on success or on error.
  const oldToast = (body) => `${(body && body.friend && body.friend.nickname) || 'Friend'} added!`;

  it('get a 200 that creates the request; their toast names the public name and their list stays without the friend', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const res = await add(a, b);
    expect(res.status).toBe(200);
    expect(oldToast(res.body)).toBe(`${b.nickname} added!`);
    expect(Object.keys(res.body).sort()).toEqual(['friend', 'requested']);
    expect(await friendIds(a)).toEqual([]);
    expect((await list(b)).requests.map((r) => r.id)).toEqual([await playerIdOf(a)]);
  });

  it('the player asked, on an old app, accepts by adding the code back, and both are friends', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await add(a, b);
    const back = await add(b, a);
    expect(oldToast(back.body)).toBe(`${a.nickname} added!`);
    expect(await friendIds(a)).toEqual([await playerIdOf(b)]);
  });
});

describe('linking devices', () => {
  it('moves open requests to the merged player and drops the ones between the two', async () => {
    const target = await newDevice();
    const joining = await newDevice();
    const asker = await newDevice();
    const asked = await newDevice();
    await add(asker, joining);
    await add(joining, asked);
    await add(joining, target);
    const [t, j] = [await playerIdOf(target), await playerIdOf(joining)];
    await mergePlayers(env, t, j);
    expect((await list(target)).requests.map((r) => r.id)).toEqual([await playerIdOf(asker)]);
    expect((await list(asked)).requests.map((r) => r.id)).toEqual([t]);
    expect((await env.DB.prepare('select count(*) as c from friend_requests where from_id = ? or to_id = ?').bind(j, j).first()).c).toBe(0);
  });
});
