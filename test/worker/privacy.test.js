import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice, randomDeviceKey, sha256Hex } from '../../src/worker/auth.js';
import { readPrivacy, visibleTo } from '../../src/worker/visibility.js';
import wranglerToml from '../../wrangler.toml?raw';

// The two privacy switches (docs/FRIENDS_PROTOCOL.md section 3.3) and visibleTo.
const BASE = 'https://example.com/api/v1';
const workerSources = import.meta.glob('../../src/worker/*.js', { query: '?raw', import: 'default', eager: true });

let serial = 0;
async function newPlayer() {
  serial += 1;
  return createDevice(env, `Privacy Tester ${serial}`);
}
const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });

async function getDevice(device) {
  const res = await SELF.fetch(`${BASE}/device`, { headers: auth(device) });
  return { status: res.status, body: await res.json() };
}

async function putPrivacy(device, body, raw) {
  const res = await SELF.fetch(`${BASE}/device/privacy`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(device ? auth(device) : {}) },
    body: raw === undefined ? JSON.stringify(body) : raw,
  });
  return { status: res.status, body: await res.json() };
}

async function befriend(a, b) {
  await env.DB.batch([
    env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(a.playerId, b.playerId),
    env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(b.playerId, a.playerId),
  ]);
}

describe('privacy switches', () => {
  it('a new player is hidden and challengeable', async () => {
    const device = await newPlayer();
    const { status, body } = await getDevice(device);
    expect(status).toBe(200);
    expect(body.showOnline).toBe(false);
    expect(body.allowChallenges).toBe(true);
    expect(await readPrivacy(env, device.playerId)).toEqual({ showOnline: false, allowChallenges: true });
  });

  it('PUT changes one switch at a time, answers the stored values, and GET /device agrees', async () => {
    const device = await newPlayer();
    const steps = [
      [{ showOnline: true }, { showOnline: true, allowChallenges: true }],
      [{ allowChallenges: false }, { showOnline: true, allowChallenges: false }],
      [{ showOnline: false, allowChallenges: true }, { showOnline: false, allowChallenges: true }],
      [{ showOnline: false }, { showOnline: false, allowChallenges: true }],
    ];
    for (const [change, stored] of steps) {
      const put = await putPrivacy(device, change);
      expect(put.status, JSON.stringify(change)).toBe(200);
      expect(put.body).toEqual(stored);
      expect((await getDevice(device)).body).toMatchObject(stored);
    }
  });

  it('the switches belong to the player, so a second device of that player sees them', async () => {
    const device = await newPlayer();
    const second = { deviceId: crypto.randomUUID(), deviceKey: randomDeviceKey() };
    await env.DB.prepare('insert into devices (id, key_hash, player_id, created_at, last_seen_at) values (?, ?, ?, 1, 1)')
      .bind(second.deviceId, await sha256Hex(second.deviceKey), device.playerId)
      .run();
    await putPrivacy(device, { showOnline: true, allowChallenges: false });
    expect((await getDevice(second)).body).toMatchObject({ showOnline: true, allowChallenges: false });
  });

  it('refuses a body with neither key or with a value that is not a boolean', async () => {
    const device = await newPlayer();
    const bad = [{}, { other: true }, { showOnline: 'yes' }, { showOnline: 1 }, { allowChallenges: null }, { showOnline: true, allowChallenges: 0 }, [], [true], 'true', null, 5];
    for (const body of bad) {
      const res = await putPrivacy(device, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error, JSON.stringify(body)).toBe('bad_privacy');
    }
    const broken = await putPrivacy(device, null, '{"showOnline":');
    expect(broken.status).toBe(400);
    expect(broken.body.error).toBe('bad_json');
    expect(await readPrivacy(env, device.playerId)).toEqual({ showOnline: false, allowChallenges: true });
  });

  it('needs a signed-in device', async () => {
    const none = await putPrivacy(null, { showOnline: true });
    expect(none.status).toBe(401);
    expect(none.body.error).toBe('bad_auth');
    const device = await newPlayer();
    const wrong = await putPrivacy({ deviceId: device.deviceId, deviceKey: 'not-the-key' }, { showOnline: true });
    expect(wrong.status).toBe(401);
    expect(await readPrivacy(env, device.playerId)).toEqual({ showOnline: false, allowChallenges: true });
  });
});

describe('visibleTo', () => {
  it('is false for a hidden friend and true once that friend chooses to be seen', async () => {
    const [viewer, subject] = [await newPlayer(), await newPlayer()];
    await befriend(viewer, subject);
    expect(await visibleTo(env, viewer.playerId, subject.playerId)).toBe(false);
    await putPrivacy(subject, { showOnline: true });
    expect(await visibleTo(env, viewer.playerId, subject.playerId)).toBe(true);
    // The choice is the subject's own: the viewer is still hidden from the subject.
    expect(await visibleTo(env, subject.playerId, viewer.playerId)).toBe(false);
  });

  it('is false for a stranger, a banned player, and for oneself', async () => {
    const [viewer, stranger, banned] = [await newPlayer(), await newPlayer(), await newPlayer()];
    await putPrivacy(stranger, { showOnline: true });
    await putPrivacy(banned, { showOnline: true });
    await putPrivacy(viewer, { showOnline: true });
    await befriend(viewer, banned);
    expect(await visibleTo(env, viewer.playerId, stranger.playerId)).toBe(false);
    expect(await visibleTo(env, viewer.playerId, banned.playerId)).toBe(true);
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(banned.playerId).run();
    expect(await visibleTo(env, viewer.playerId, banned.playerId)).toBe(false);
    expect(await visibleTo(env, viewer.playerId, viewer.playerId)).toBe(false);
  });

  it('is the only Worker file that names the show_online column', () => {
    const files = Object.entries(workerSources);
    expect(files.length).toBeGreaterThan(20);
    const naming = files.filter(([, text]) => text.includes('show_online')).map(([path]) => path.split('/').pop());
    expect(naming).toEqual(['visibility.js']);
  });
});

describe('Friends Live configuration (wrangler.toml)', () => {
  const previews = wranglerToml.slice(wranglerToml.indexOf('[previews.vars]'));
  const production = wranglerToml.slice(0, wranglerToml.indexOf('[previews.vars]'));

  it('declares RL_LIVE at 6 a minute for production (4109) and previews (5109)', () => {
    expect(production).toMatch(/\[\[ratelimits\]\]\nname = "RL_LIVE"\nnamespace_id = "4109"\n\s*\[ratelimits\.simple\]\n\s*limit = 6\n\s*period = 60/);
    expect(previews).toMatch(/\[\[previews\.ratelimits\]\]\nname = "RL_LIVE"\nnamespace_id = "5109"\n\s*\[previews\.ratelimits\.simple\]\n\s*limit = 6\n\s*period = 60/);
    expect(typeof env.RL_LIVE.limit).toBe('function');
  });

  it('sets the live mode and the lease times in both places', () => {
    for (const part of [production, previews]) {
      expect(part).toContain('LIVE_MODE = "ws"');
      expect(part).toContain('LIVE_LEASE_S = "240"');
      expect(part).toContain('LIVE_RENEW_S = "180"');
    }
    expect(env.LIVE_MODE).toBe('ws');
    expect(env.LIVE_LEASE_S).toBe('240');
    expect(env.LIVE_RENEW_S).toBe('180');
  });
});
