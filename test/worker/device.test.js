import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { isPresetNickname, nicknameOptions, validateNickname } from '../../src/worker/nickname.js';

const BASE = 'https://example.com/api/v1';

let clientIp = 0;
function createDevice(nickname) {
  // Each call acts as a different client IP so RL_REGISTER (5/min per IP) never trips.
  clientIp += 1;
  return SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.0.0.${clientIp}` },
    body: JSON.stringify(nickname == null ? {} : { nickname }),
  });
}

function authHeader(created) {
  return { Authorization: `Device ${created.deviceId}.${created.deviceKey}` };
}

describe('device identity + routes', () => {
  it('POST /device creates an anonymous device with a preset nickname', async () => {
    const res = await createDevice();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['deviceId', 'deviceKey', 'nickname']);
    expect(body.deviceId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(body.deviceKey).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(isPresetNickname(body.nickname)).toBe(true);
  });

  it('GET /device returns the full profile shape with valid auth', async () => {
    const created = await (await createDevice()).json();
    const res = await SELF.fetch(`${BASE}/device`, { headers: authHeader(created) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      deviceId: created.deviceId,
      nickname: created.nickname,
      streak: 0,
      bestStreak: 0,
      dailyPlayed: 0,
      h2h: { wins: 0, losses: 0 },
      showOnline: false,
      allowChallenges: true,
    });
  });

  it('rejects a wrong key with 401 bad_auth', async () => {
    const created = await (await createDevice()).json();
    const res = await SELF.fetch(`${BASE}/device`, {
      headers: { Authorization: `Device ${created.deviceId}.not-the-right-key` },
    });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('bad_auth');
  });

  it('rejects a missing auth header with 401 bad_auth', async () => {
    const res = await SELF.fetch(`${BASE}/device`);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('bad_auth');
  });

  it('refuses a typed nickname: custom names are switched off', async () => {
    const res = await createDevice('Dragon Fan 99');
    expect(res.status).toBe(400);
  });

  it('still rejects a custom nickname that breaks the 3–16 char rule', async () => {
    const res = await createDevice('hello there friend');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_nickname');
  });

  it('PUT /device/nickname updates to another preset nickname', async () => {
    const created = await (await createDevice()).json();
    const next = nicknameOptions(1)[0];
    const res = await SELF.fetch(`${BASE}/device/nickname`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(created) },
      body: JSON.stringify({ nickname: next }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ nickname: next });
  });

  it('DELETE /device removes the row and cascades to its data', async () => {
    const created = await (await createDevice()).json();
    const row = await env.DB.prepare('select player_id from devices where id = ?').bind(created.deviceId).first();
    await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)')
      .bind(row.player_id, '2026-11-02', 1)
      .run();

    const del = await SELF.fetch(`${BASE}/device`, { method: 'DELETE', headers: authHeader(created) });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ deleted: true });

    const gone = await SELF.fetch(`${BASE}/device`, { headers: authHeader(created) });
    expect(gone.status).toBe(401);

    const starts = await env.DB.prepare('select count(*) as c from daily_starts where player_id = ?')
      .bind(row.player_id)
      .first();
    expect(starts.c).toBe(0);
  });
});

describe('nickname rules', () => {
  it('GET /nicknames/options returns 6 distinct presets and the custom flag (off)', async () => {
    const res = await SELF.fetch(`${BASE}/nicknames/options`);
    expect(res.status).toBe(200);
    const { options, customAllowed } = await res.json();
    expect(options).toHaveLength(6);
    expect(new Set(options).size).toBe(6);
    for (const option of options) expect(isPresetNickname(option)).toBe(true);
    expect(customAllowed).toBe(false);
  });

  it('GET /nicknames/random returns one fresh preset', async () => {
    const res = await SELF.fetch(`${BASE}/nicknames/random`);
    expect(res.status).toBe(200);
    const { nickname } = await res.json();
    expect(isPresetNickname(nickname)).toBe(true);
  });

  it('rejects custom names when custom names are disabled', () => {
    expect(validateNickname('Dragon Fan 99', { allowCustom: false }).ok).toBe(false);
  });

  it('accepts a clean custom name when custom names are enabled', () => {
    const result = validateNickname('Dragon Fan 99', { allowCustom: true });
    expect(result.ok).toBe(true);
    expect(result.nickname).toBe('Dragon Fan 99');
  });

  it('rejects blocklisted custom names, including leetspeak', () => {
    expect(validateNickname('fuck dragon', { allowCustom: true }).ok).toBe(false);
    expect(validateNickname('sh1t dragon', { allowCustom: true }).ok).toBe(false);
    expect(validateNickname('a$$hole', { allowCustom: true }).ok).toBe(false);
  });

  it('enforces 3–16 chars and the allowed character set', () => {
    expect(validateNickname('ab', { allowCustom: true }).ok).toBe(false);
    expect(validateNickname('a'.repeat(17), { allowCustom: true }).ok).toBe(false);
    expect(validateNickname('bad!name', { allowCustom: true }).ok).toBe(false);
  });
});
