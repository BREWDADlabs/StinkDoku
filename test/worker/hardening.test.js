// Limits on what an outside caller can send: request bodies are limited in bytes, the guess limits on the scene upload
// password and the admin token apply even when the client address header is missing, and a limiter that is down is
// logged instead of failing silently (while still letting players through).
import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index.js';
import { allow } from '../../src/worker/ratelimit.js';
import { readJson } from '../../src/worker/util.js';

const BASE = 'https://example.com/api/v1';

/** A POST whose body arrives as a stream, so it carries no Content-Length and only the bytes can be counted. */
function streamed(text) {
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  return new Request(`${BASE}/x`, { method: 'POST', body, duplex: 'half', headers: { 'Content-Type': 'application/json' } });
}

describe('readJson limits the body in bytes', () => {
  it('refuses a body of multi-byte text that is under the limit in characters but over it in bytes', async () => {
    const text = JSON.stringify({ name: '€'.repeat(3000) }); // about 3,000 characters, about 9,000 bytes
    expect(text.length).toBeLessThan(8192);
    const result = await readJson(streamed(text));
    expect(result.error && result.error.status).toBe(413);
  });

  it('still reads a body that is under the limit in bytes, multi-byte text included', async () => {
    const result = await readJson(streamed(JSON.stringify({ name: 'Ünïcødé 🐉' })));
    expect(result.body).toEqual({ name: 'Ünïcødé 🐉' });
  });
});

describe('guess limits without a client address', () => {
  const keys = [];
  const denyAndRecord = { limit: async ({ key }) => { keys.push(key); return { success: false }; } };

  it('scene upload password tries fall back to one shared key instead of skipping the limit', async () => {
    const fakeEnv = { ...env, SCENE_UPLOAD_PASSWORD: 'test-scene-upload', RL_REGISTER: denyAndRecord };
    const res = await worker.fetch(new Request('https://example.com/scene-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=test-scene-upload',
    }), fakeEnv, {});
    expect(res.status).toBe(429);
    expect(keys.at(-1)).toBe('scene:unknown');
  });

  it('admin token tries fall back to one shared key instead of skipping the limit', async () => {
    const fakeEnv = { ...env, ADMIN_TOKEN: 'test-admin-token', RL_REGISTER: denyAndRecord };
    const res = await worker.fetch(new Request(`${BASE}/admin/nicknames/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin-token' },
      body: '{}',
    }), fakeEnv, {});
    expect(res.status).toBe(429);
    expect(keys.at(-1)).toBe('admin:unknown');
  });
});

describe('a limiter that is down', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lets the request through and logs every failure, not just the first', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { limit: async () => { throw new Error('limiter unavailable'); } };
    expect(await allow(broken, 'device:1')).toBe(true);
    expect(await allow(broken, 'device:2')).toBe(true);
    expect(error).toHaveBeenCalledTimes(2);
    // The log names the failure but never the key, which can hold a client address.
    expect(String(error.mock.calls[0])).toContain('limiter unavailable');
    expect(String(error.mock.calls[0])).not.toContain('device:1');
  });
});
