import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { adminNicknameResetRoute } from '../../src/worker/admin.js';
import { isPresetNickname } from '../../src/worker/nickname.js';

const BASE = 'https://example.com/api/v1';
const TOKEN = 'test-admin-token';

let clientIp = 0;
// A device holding `nickname`. Typed names cannot be registered any more, so the name is stored the way an older
// server stored it (the case moderation is for).
async function newDevice(nickname) {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.6.0.${clientIp}` },
    body: '{}',
  });
  const device = await res.json();
  if (nickname == null) return device;
  await env.DB.prepare('update players set nickname = ? where id = (select player_id from devices where id = ?)').bind(nickname, device.deviceId).run();
  return { ...device, nickname };
}

const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });

// Each call comes from its own test address, so the per-address guess limit on the token does not run out mid-file.
let resetIp = 0;
function reset(body, token, extraEnv = {}) {
  resetIp += 1;
  return adminNicknameResetRoute(
    new Request(`${BASE}/admin/nicknames/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': `10.7.0.${resetIp}`,
        ...(token === undefined ? {} : { 'x-admin-token': token }),
      },
      body: JSON.stringify(body),
    }),
    { ...env, ADMIN_TOKEN: TOKEN, ...extraEnv }
  );
}

async function nicknameOf(deviceId) {
  const row = await env.DB.prepare(
    'select p.nickname as nickname, p.banned as banned from devices d join players p on p.id = d.player_id where d.id = ?'
  ).bind(deviceId).first();
  return row;
}

describe('POST /api/v1/admin/nicknames/reset', () => {
  it('is inert when ADMIN_TOKEN is not configured', async () => {
    const res = await reset({ nickname: 'Shared Dragon' }, TOKEN, { ADMIN_TOKEN: undefined });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('admin_disabled');
  });

  it('rejects a missing or wrong token', async () => {
    const missing = await reset({ nickname: 'Shared Dragon' }, undefined);
    expect(missing.status).toBe(401);
    expect((await missing.json()).error).toBe('bad_admin_token');

    const wrong = await reset({ nickname: 'Shared Dragon' }, 'not-the-token');
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error).toBe('bad_admin_token');
  });

  it('rejects a request that identifies nobody', async () => {
    const res = await reset({}, TOKEN);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_request');
  });

  it('resets every device using a bad nickname, case-insensitively', async () => {
    const first = await newDevice('Shared Dragon');
    const second = await newDevice('shared dragon');
    const untouched = await newDevice();

    const res = await reset({ nickname: 'ShArEd DrAgOn' }, TOKEN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reset: 2, banned: 0 });

    for (const device of [first, second]) {
      const row = await nicknameOf(device.deviceId);
      expect(row.nickname).not.toBe('Shared Dragon');
      expect(isPresetNickname(row.nickname)).toBe(true);
      expect(row.banned).toBe(0);
    }
    expect((await nicknameOf(untouched.deviceId)).nickname).toBe(untouched.nickname);
  });

  it('resets a single device by id, and reports zero for an unknown one', async () => {
    const device = await newDevice('Rude Dragon');
    const res = await reset({ deviceId: device.deviceId }, TOKEN);
    expect(await res.json()).toEqual({ reset: 1, banned: 0 });
    expect(isPresetNickname((await nicknameOf(device.deviceId)).nickname)).toBe(true);

    const none = await reset({ nickname: 'Nobody Has This Name' }, TOKEN);
    expect(await none.json()).toEqual({ reset: 0, banned: 0 });
  });

  it('can ban as well as reset', async () => {
    const device = await newDevice('Very Rude Name');
    const res = await reset({ deviceId: device.deviceId, ban: true }, TOKEN);
    expect(await res.json()).toEqual({ reset: 1, banned: 1 });

    const row = await nicknameOf(device.deviceId);
    expect(row.banned).toBe(1);
    expect(isPresetNickname(row.nickname)).toBe(true);

    // A banned device can no longer add friends.
    const add = await SELF.fetch(`${BASE}/friends`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(device) },
      body: JSON.stringify({ code: 'ZZZZZZ' }),
    });
    expect(add.status).toBe(403);
    expect((await add.json()).error).toBe('banned');
  });

  it('is reachable through the Worker route and inert by default', async () => {
    const res = await SELF.fetch(`${BASE}/admin/nicknames/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'anything' },
      body: JSON.stringify({ nickname: 'Shared Dragon' }),
    });
    // wrangler.toml deliberately does not set ADMIN_TOKEN, so this is the shipped state.
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('admin_disabled');
  });
});
