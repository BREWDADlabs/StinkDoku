import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { createDevice } from '../../src/worker/auth.js';
import { allow } from '../../src/worker/ratelimit.js';

const BASE = 'https://example.com/api/v1';
const deny = { limit: async () => ({ success: false }) };
const permit = { limit: async () => ({ success: true }) };

describe('rate limiting', () => {
  it('allow() denies on success:false and allows otherwise', async () => {
    expect(await allow(deny, 'k')).toBe(false);
    expect(await allow(permit, 'k')).toBe(true);
    expect(await allow(undefined, 'k')).toBe(true); // missing binding → allow
    expect(await allow({ limit: async () => { throw new Error('boom'); } }, 'k')).toBe(true);
  });

  it('POST /device returns 429 rate_limited when RL_REGISTER denies', async () => {
    const fakeEnv = { DB: env.DB, RL_REGISTER: deny, ALLOW_CUSTOM_NICKNAMES: 'false' };
    const res = await worker.fetch(new Request(`${BASE}/device`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }), fakeEnv);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('rate_limited');
  });

  it('POST /device succeeds when RL_REGISTER permits', async () => {
    const fakeEnv = { DB: env.DB, RL_REGISTER: permit, ALLOW_CUSTOM_NICKNAMES: 'false' };
    const res = await worker.fetch(new Request(`${BASE}/device`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }), fakeEnv);
    expect(res.status).toBe(200);
  });

  it('authenticated routes return 429 rate_limited when RL_DEVICE denies', async () => {
    const created = await createDevice(env, 'Puffy Snortwing 42');
    const fakeEnv = { DB: env.DB, RL_DEVICE: deny };
    const res = await worker.fetch(new Request(`${BASE}/device`, {
      headers: { Authorization: `Device ${created.deviceId}.${created.deviceKey}` },
    }), fakeEnv);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('rate_limited');
  });
});

describe('guess limits on secrets and on room creation', () => {
  const ip = { 'cf-connecting-ip': '203.0.113.9' };
  const keys = [];
  const denyAndRecord = { limit: async ({ key }) => { keys.push(key); return { success: false }; } };

  it('scene upload password tries are limited per client IP', async () => {
    const fakeEnv = { ...env, SCENE_UPLOAD_PASSWORD: 'test-scene-upload', RL_REGISTER: denyAndRecord };
    const res = await worker.fetch(new Request('https://example.com/scene-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...ip },
      body: 'password=test-scene-upload',
    }), fakeEnv, {});
    expect(res.status).toBe(429);
    expect(res.headers.get('Set-Cookie')).toBeNull(); // even the right password gets no session while limited
    expect(keys.at(-1)).toBe('scene:203.0.113.9');
  });

  it('admin token tries are limited per client IP', async () => {
    const fakeEnv = { ...env, ADMIN_TOKEN: 'test-admin-token', RL_REGISTER: denyAndRecord };
    const res = await worker.fetch(new Request(`${BASE}/admin/nicknames/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin-token', ...ip },
      body: '{}',
    }), fakeEnv, {});
    expect(res.status).toBe(429);
    expect(keys.at(-1)).toBe('admin:203.0.113.9');
  });

  it('room creation is limited per client IP', async () => {
    const fakeEnv = { ...env, RL_CHALLENGE: denyAndRecord };
    const res = await worker.fetch(new Request(`${BASE}/h2h/rooms`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...ip }, body: '{}',
    }), fakeEnv, {});
    expect(res.status).toBe(429);
    expect(keys.at(-1)).toBe('room:203.0.113.9');
  });

  it('a scene path with a broken % escape is a 404, not a server error', async () => {
    const res = await worker.fetch(new Request('https://example.com/scenes/%E0%A4%A.webp'), env, {});
    expect(res.status).toBe(404);
  });
});
