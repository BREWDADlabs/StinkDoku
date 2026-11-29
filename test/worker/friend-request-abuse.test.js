import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice, sha256Hex } from '../../src/worker/auth.js';
import { gcIdentityHash } from '../../src/worker/gamecenter.js';
import { claimPlatformIdentity } from '../../src/worker/identity.js';
import { addFriendRoute, declineRequestRoute } from '../../src/worker/friends.js';
import { syncPlatformRoute } from '../../src/worker/platforms.js';
import { mergePlayers } from '../../src/worker/link.js';

// Friend requests cannot be taken over or repeated against the player asked:
// - a platform match goes only to a player whose identity the server verified (Game Center, platform_identities);
//   a hash a client merely claims receives nothing, so nobody can stand in for another player;
// - a decline is remembered for DECLINE_MEMORY_MS against both routes;
// - /friends/platform has the friend rate limit, and nobody holds more than MAX_INCOMING_REQUESTS open requests.
const BASE = 'https://example.com/api/v1';
const DAY = 24 * 60 * 60 * 1000;
const WINDOW = 30 * DAY;

let clientIp = 0;
async function newDevice() {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.13.${Math.floor(clientIp / 200)}.${clientIp % 200}` },
    body: JSON.stringify({}),
  });
  const device = await res.json();
  const row = await env.DB.prepare('select player_id from devices where id = ?').bind(device.deviceId).first();
  return { ...device, playerId: row.player_id };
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
const sync = (device, body) => call(device, 'POST', '/friends/platform', body);
const requestRows = async (from, to) =>
  (await env.DB.prepare('select count(*) as c from friend_requests where from_id = ? and to_id = ?').bind(from.playerId, to.playerId).first()).c;

// A Game Center account the server verified for this device's player (what POST /link/platform stores).
async function verify(device, teamPlayerId) {
  const hash = await gcIdentityHash(teamPlayerId);
  const result = await claimPlatformIdentity(env, { id: device.deviceId, player_id: device.playerId }, hash);
  expect(result.error).toBeUndefined();
  return hash;
}

// Direct route calls at a chosen server time. The two rate limits are opened so a test can make more calls than a
// minute allows; the friend limit itself has its own test below.
const permit = { limit: async () => ({ success: true }) };
const openEnv = { ...env, RL_FRIENDS: permit, RL_DEVICE: permit };
const post = (device, path, body) =>
  new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth(device) },
    body: JSON.stringify(body || {}),
  });
const addAt = async (device, other, now) => {
  const res = await addFriendRoute(post(device, '/friends', { code: (await list(other)).friendCode }), openEnv, now);
  return { status: res.status, body: await res.json() };
};
const syncAt = async (device, body, now) => {
  const res = await syncPlatformRoute(post(device, '/friends/platform', body), openEnv, now);
  return { status: res.status, body: await res.json() };
};
const declineAt = (device, from, now) =>
  declineRequestRoute(post(device, `/friends/requests/${from.playerId}/decline`), openEnv, from.playerId, now);

describe('a platform match goes only to a verified identity', () => {
  it('a third party holding the victim\'s unverified hash cannot see, receive or accept the request; the real player can', async () => {
    const victim = await newDevice(); // V: signed in to Game Center, verified by the server
    const friend = await newDevice(); // F: has V in their Game Center friends
    const squatter = await newDevice(); // X: claims V's hashes as its own
    const squatter2 = await newDevice();
    const verifiedHash = await verify(victim, `T-victim-${clientIp}`);
    const clientHash = await sha256Hex(`ios:G-victim-${clientIp}`);
    await sync(victim, { platform: 'ios', selfHash: clientHash, friendHashes: [] });
    // X sends the hashes as its own selfHash: the client form, and the very hash the server verified for V.
    expect((await sync(squatter, { platform: 'ios', selfHash: verifiedHash, friendHashes: [] })).status).toBe(200);
    expect((await sync(squatter2, { platform: 'ios', selfHash: clientHash, friendHashes: [] })).status).toBe(200);

    const res = await sync(friend, { platform: 'ios', selfHash: await sha256Hex(`ios:G-friend-${clientIp}`), friendHashes: [verifiedHash, clientHash] });
    expect(res.body).toEqual({ linked: 0, requested: 1 });

    for (const x of [squatter, squatter2]) {
      expect(await requestRows(friend, x)).toBe(0);
      expect((await list(x)).requests).toEqual([]);
      expect((await call(x, 'POST', `/friends/requests/${friend.playerId}/accept`)).status).toBe(404);
      expect((await list(x)).friends).toEqual([]);
      expect((await call(x, 'POST', '/h2h/challenge', { friendId: friend.playerId })).status).toBe(403);
    }

    expect((await list(victim)).requests.map((r) => r.id)).toEqual([friend.playerId]);
    expect((await call(victim, 'POST', `/friends/requests/${friend.playerId}/accept`)).status).toBe(200);
    expect((await list(victim)).friends.map((f) => f.id)).toEqual([friend.playerId]);
  });

  it('the app hashes a Game Center friend the way the server stores a verified account', async () => {
    // app/src/game/platformLink.test.ts expects this hash for the friend with team player id 'F1T'.
    expect(await gcIdentityHash('F1T')).toBe('c55b57e62155ab5456b085153400ff5cf229388281dee191bc9ceec31a152876');
  });

  it('unverified iOS hashes and Play Games hashes match nobody', async () => {
    const a = await newDevice();
    const b = await newDevice();
    for (const platform of ['ios', 'android']) {
      const bHash = await sha256Hex(`${platform}:b-${clientIp}`);
      await sync(b, { platform, selfHash: bHash, friendHashes: [] });
      const res = await sync(a, { platform, selfHash: await sha256Hex(`${platform}:a-${clientIp}`), friendHashes: [bHash] });
      expect(res.body).toEqual({ linked: 0, requested: 0 });
    }
    expect(await requestRows(a, b)).toBe(0);
  });
});

describe('a decline is remembered', () => {
  it('for the whole window, against add by code and platform sync, and expires after it', async () => {
    const asker = await newDevice();
    const asked = await newDevice();
    const askedHash = await verify(asked, `T-asked-${clientIp}`);
    const syncBody = { platform: 'ios', selfHash: await sha256Hex(`ios:asker-${clientIp}`), friendHashes: [askedHash] };
    const t0 = Date.now();

    // A code request, declined.
    expect((await addAt(asker, asked, t0)).body.requested).toBe(true);
    expect((await declineAt(asked, asker, t0)).status).toBe(200);

    // Inside the window nothing brings the request back, however often the asker tries. The asker is told what it is
    // always told, so a decline is never revealed.
    for (const offset of [1000, DAY, WINDOW - 1000]) {
      const again = await addAt(asker, asked, t0 + offset);
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ requested: true });
      expect((await syncAt(asker, syncBody, t0 + offset)).body).toEqual({ linked: 0, requested: 0 });
      expect(await requestRows(asker, asked)).toBe(0);
    }
    expect((await list(asked)).requests).toEqual([]);

    // After the window a platform sync may ask again; declined again, add by code stays quiet for a new window.
    const t1 = t0 + WINDOW + 1000;
    expect((await syncAt(asker, syncBody, t1)).body).toEqual({ linked: 0, requested: 1 });
    expect((await declineAt(asked, asker, t1)).status).toBe(200);
    for (let i = 0; i < 6; i++) await addAt(asker, asked, t1 + 1000 + i);
    expect((await syncAt(asker, syncBody, t1 + WINDOW - 1000)).body.requested).toBe(0);
    expect(await requestRows(asker, asked)).toBe(0);

    expect((await addAt(asker, asked, t1 + WINDOW + 1000)).body.requested).toBe(true);
    expect(await requestRows(asker, asked)).toBe(1);
  });

  it('the player who declined can still ask the asker, and accepting makes them friends', async () => {
    const asker = await newDevice();
    const asked = await newDevice();
    const t0 = Date.now();
    await addAt(asker, asked, t0);
    await declineAt(asked, asker, t0);
    expect((await addAt(asked, asker, t0 + 1000)).body.requested).toBe(true);
    expect(await requestRows(asked, asker)).toBe(1);
    expect((await call(asker, 'POST', `/friends/requests/${asked.playerId}/accept`)).status).toBe(200);
    expect((await list(asked)).friends.map((f) => f.id)).toEqual([asker.playerId]);
  });
});

describe('a remembered decline survives linking devices', () => {
  it('follows the player who declined into the merged player', async () => {
    const asker = await newDevice();
    const asked = await newDevice();
    const target = await newDevice(); // the asked player's other device, which keeps its player on linking
    const t0 = Date.now();
    await addAt(asker, asked, t0);
    await declineAt(asked, asker, t0);
    await list(target); // gives the target its friend code, as an app does on its first Friends screen
    await mergePlayers(env, target.playerId, asked.playerId, t0 + 1000);
    expect((await addAt(asker, target, t0 + 2000)).body.requested).toBe(true);
    expect(await requestRows(asker, target)).toBe(0);
  });
});

describe('the platform route is rate limited', () => {
  it('answers 429 when RL_FRIENDS denies, and writes nothing', async () => {
    const asker = await newDevice();
    const asked = await newDevice();
    const askedHash = await verify(asked, `T-limited-${clientIp}`);
    const denying = { ...env, RL_FRIENDS: { limit: async () => ({ success: false }) } };
    const body = { platform: 'ios', selfHash: await sha256Hex(`ios:limited-${clientIp}`), friendHashes: [askedHash] };
    const res = await syncPlatformRoute(post(asker, '/friends/platform', body), denying);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('rate_limited');
    expect(await requestRows(asker, asked)).toBe(0);
  });
});

describe('open incoming requests are capped', () => {
  it('a player holding 50 open requests gets no more, by code or by platform', async () => {
    const target = await newDevice();
    const targetHash = await verify(target, `T-flooded-${clientIp}`);
    const now = Date.now();
    const statements = [];
    for (let i = 0; i < 50; i++) {
      const asker = await createDevice(env, `Puffy Snortwing ${i}`, now);
      statements.push(
        env.DB.prepare("insert into friend_requests (from_id, to_id, source, created_at) values (?, ?, 'code', ?)").bind(asker.playerId, target.playerId, now + i)
      );
    }
    await env.DB.batch(statements);

    const late = await newDevice();
    const byCode = await addAt(late, target, now + 1000);
    expect(byCode.status).toBe(200);
    expect(byCode.body).toMatchObject({ requested: true });
    const byPlatform = await syncAt(late, { platform: 'ios', selfHash: await sha256Hex(`ios:late-${clientIp}`), friendHashes: [targetHash] }, now + 1000);
    expect(byPlatform.body).toEqual({ linked: 0, requested: 0 });
    expect(await requestRows(late, target)).toBe(0);
    const open = await env.DB.prepare('select count(*) as c from friend_requests where to_id = ?').bind(target.playerId).first();
    expect(open.c).toBe(50);

    // Answering one makes room again.
    const [oldest] = (await env.DB.prepare('select from_id from friend_requests where to_id = ? order by created_at limit 1').bind(target.playerId).all()).results;
    await declineAt(target, { playerId: oldest.from_id }, now + 2000);
    expect((await addAt(late, target, now + 3000)).body.requested).toBe(true);
    expect(await requestRows(late, target)).toBe(1);
  });
});
