import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { sha256Hex } from '../../src/worker/auth.js';
import { MAX_FRIEND_HASHES, isPlatform, isValidHash, normalizeHashes } from '../../src/worker/platforms.js';
import { gcIdentityHash } from '../../src/worker/gamecenter.js';
import { claimPlatformIdentity } from '../../src/worker/identity.js';

const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice() {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.8.0.${clientIp}` },
    body: JSON.stringify({}),
  });
  return res.json();
}

const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });

// The client hashes '<platform>:<raw player id>' so the raw id never leaves the device.
const hashFor = (platform, rawId) => sha256Hex(`${platform}:${rawId}`);

// A friend hash matches only a Game Center account the server verified (POST /link/platform). Returns that
// account's hash, which is also how the client hashes a Game Center friend's team player id.
async function verified(device, teamPlayerId) {
  const hash = await gcIdentityHash(teamPlayerId);
  const row = await env.DB.prepare('select id, player_id from devices where id = ?').bind(device.deviceId).first();
  await claimPlatformIdentity(env, row, hash);
  return hash;
}

async function syncPlatform(device, body) {
  const res = await SELF.fetch(`${BASE}/friends/platform`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth(device) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function friendNames(device) {
  const res = await SELF.fetch(`${BASE}/friends`, { headers: auth(device) });
  return (await res.json()).friends.map((f) => f.nickname);
}

// Friend edges join players, not devices, so tests need the player behind a device.
async function playerIdOf(device) {
  const row = await env.DB.prepare('select player_id from devices where id = ?').bind(device.deviceId).first();
  return row.player_id;
}

describe('platform hash helpers', () => {
  it('validates platforms and hashes', () => {
    expect(isPlatform('ios')).toBe(true);
    expect(isPlatform('android')).toBe(true);
    expect(isPlatform('windows')).toBe(false);
    expect(isValidHash('a'.repeat(64))).toBe(true);
    expect(isValidHash('a'.repeat(63))).toBe(false);
    expect(isValidHash('z'.repeat(64))).toBe(false);
    expect(isValidHash(null)).toBe(false);
  });

  it('normalizes: drops junk, lower-cases, de-duplicates and caps', () => {
    const good = 'b'.repeat(64);
    expect(normalizeHashes([good, good.toUpperCase(), 'nope', null, 42])).toEqual([good]);
    const many = Array.from({ length: MAX_FRIEND_HASHES + 25 }, (_, i) =>
      i.toString(16).padStart(64, '0')
    );
    expect(normalizeHashes(many)).toHaveLength(MAX_FRIEND_HASHES);
    expect(normalizeHashes('not-an-array')).toEqual([]);
  });
});

describe('POST /api/v1/friends/platform', () => {
  it('requires auth and validates the payload', async () => {
    const unauth = await SELF.fetch(`${BASE}/friends/platform`, { method: 'POST' });
    expect(unauth.status).toBe(401);

    const device = await newDevice();
    const badPlatform = await syncPlatform(device, { platform: 'windows', selfHash: 'a'.repeat(64) });
    expect(badPlatform.status).toBe(400);
    expect(badPlatform.body.error).toBe('bad_platform');

    const badHash = await syncPlatform(device, { platform: 'ios', selfHash: 'short' });
    expect(badHash.status).toBe(400);
    expect(badHash.body.error).toBe('bad_hash');
  });

  it('stores only the hash and links nothing when nobody matches', async () => {
    const device = await newDevice();
    const selfHash = await hashFor('ios', 'player-1');
    const result = await syncPlatform(device, {
      platform: 'ios',
      selfHash,
      friendHashes: [await hashFor('ios', 'stranger-1')],
    });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ linked: 0, requested: 0 });

    const row = await env.DB.prepare('select * from device_platforms where device_id = ?')
      .bind(device.deviceId)
      .first();
    expect(row.platform).toBe('ios');
    expect(row.platform_id_hash).toBe(selfHash);

    // The raw platform id is nowhere in the database.
    const raw = await env.DB.prepare(
      'select count(*) as c from device_platforms where platform_id_hash = ?'
    )
      .bind('player-1')
      .first();
    expect(raw.c).toBe(0);
  });

  it('a match sends a friend request; accepting it makes a platform friendship both ways', async () => {
    const a = await newDevice();
    const b = await newDevice();
    // A is verified, B is not yet: A's sync asks nobody, B's sync asks A.
    const aHash = await verified(a, `T-a-${clientIp}`);
    const bHash = await gcIdentityHash(`T-b-${clientIp}`);

    await syncPlatform(a, { platform: 'ios', selfHash: aHash, friendHashes: [bHash] });
    const second = await syncPlatform(b, { platform: 'ios', selfHash: bHash, friendHashes: [aHash] });
    expect(second.body).toEqual({ linked: 0, requested: 1 });
    expect(await friendNames(a)).toEqual([]);
    expect(await friendNames(b)).toEqual([]);

    const accepted = await SELF.fetch(`${BASE}/friends/requests/${await playerIdOf(b)}/accept`, { method: 'POST', headers: auth(a) });
    expect(accepted.status).toBe(200);
    expect(await friendNames(a)).toEqual([b.nickname]);
    expect(await friendNames(b)).toEqual([a.nickname]);

    const edge = await env.DB.prepare('select source from friends where player_id = ? and friend_id = ?')
      .bind(await playerIdOf(a), await playerIdOf(b))
      .first();
    expect(edge.source).toBe('platform');
  });

  it('is idempotent: re-syncing does not duplicate the request or befriend', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const aHash = await verified(a, `T-a-${clientIp}`);
    const bHash = await verified(b, `T-b-${clientIp}`);
    expect((await syncPlatform(a, { platform: 'ios', selfHash: aHash, friendHashes: [bHash] })).body).toEqual({ linked: 0, requested: 1 });
    await syncPlatform(b, { platform: 'ios', selfHash: bHash, friendHashes: [aHash] });

    const again = await syncPlatform(b, { platform: 'ios', selfHash: bHash, friendHashes: [aHash] });
    expect(again.body).toEqual({ linked: 0, requested: 0 });
    expect(await friendNames(b)).toEqual([]);
    const rows = await env.DB.prepare('select count(*) as c from friend_requests where from_id in (?, ?)')
      .bind(await playerIdOf(a), await playerIdOf(b)).first();
    expect(rows.c).toBe(1);
  });

  it('does not link the same raw id across different platforms', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await syncPlatform(a, { platform: 'ios', selfHash: await hashFor('ios', 'shared'), friendHashes: [] });
    const result = await syncPlatform(b, {
      platform: 'android',
      selfHash: await hashFor('android', 'shared'),
      friendHashes: [await hashFor('android', 'shared')],
    });
    expect(result.body).toEqual({ linked: 0, requested: 0 });
    expect(await friendNames(b)).toEqual([]);
  });

  it('never links a banned device', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const aHash = await hashFor('ios', 'a');
    const bHash = await verified(b, `T-banned-${clientIp}`);

    // B has a verified account and a platform row from before, then gets banned.
    await syncPlatform(b, { platform: 'ios', selfHash: bHash, friendHashes: [] });
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(await playerIdOf(b)).run();

    // A's friend list still contains B's hash, but B must not be linked.
    const result = await syncPlatform(a, { platform: 'ios', selfHash: aHash, friendHashes: [bHash] });
    expect(result.body).toEqual({ linked: 0, requested: 0 });
    expect(await friendNames(a)).toEqual([]);

    // A banned device cannot sync at all.
    const banned = await syncPlatform(b, { platform: 'ios', selfHash: bHash, friendHashes: [aHash] });
    expect(banned.status).toBe(403);
    expect(banned.body.error).toBe('banned');
  });
});
