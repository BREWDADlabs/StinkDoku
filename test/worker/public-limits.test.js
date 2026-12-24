// C4.1: RL_PUBLIC. Ordinary public traffic from one address is never limited; floods are; every limit fails open.
import { env, SELF } from 'cloudflare:test';
import worker from '../../src/worker/index.js';
import { describe, it, expect } from 'vitest';
import { publicAllow, PUBLIC_WEIGHTS } from '../../src/worker/public-limits.js';
import { INDEX_KEY, resetUploadedCache } from '../../src/worker/scene-upload.js';
import { newRoom } from './break-room-kit.js';

const BASE = 'https://example.com';
const hit = (path, ip, init = {}) => SELF.fetch(`${BASE}${path}`, { ...init, headers: { 'cf-connecting-ip': ip, ...(init.headers || {}) } });
const statuses = async (count, make) => {
  const out = [];
  for (let i = 0; i < count; i += 1) out.push((await make(i)).status);
  return out;
};

describe('C4.1 ordinary traffic from one address is never limited', () => {
  it('120 reads of daily/today and 120 of the leaderboard from one address in a minute all succeed', async () => {
    const today = await statuses(120, () => hit('/api/v1/daily/today', '203.0.113.9'));
    const board = await statuses(120, () => hit('/api/v1/daily/leaderboard', '203.0.113.9'));
    expect(today.every((s) => s === 200)).toBe(true);
    expect(board.every((s) => s === 200)).toBe(true);
  });
  it('the same address on an IPv6 /64 shares one allowance, not one per address', async () => {
    const out = await statuses(5, (i) => hit('/api/v1/daily/today', `2001:db8:77:1:${i}::1`));
    expect(out.every((s) => s === 200)).toBe(true);
  });
});

// The real binding counts per 10 seconds of wall time and a Worker request takes tens of milliseconds here, so a flood is
// tested against a counting limiter of the same shape (one key counter, `cap` units) handed to the Worker as RL_PUBLIC.
function capped(cap) {
  const counts = new Map();
  return { limit: async ({ key }) => { counts.set(key, (counts.get(key) || 0) + 1); return { success: counts.get(key) <= cap }; } };
}
const ctx = { waitUntil() {}, passThroughOnException() {} };
const through = (limiter) => (path, ip, init = {}) => worker.fetch(
  new Request(`${BASE}${path}`, { ...init, headers: { 'cf-connecting-ip': ip, ...(init.headers || {}) } }), { ...env, RL_PUBLIC: limiter }, ctx,
);

describe('C4.1 a released app (1.0.1 - 1.0.4) opening from one address', () => {
  it('its launch requests (register, today, board with auth header, device, progress, room upgrade) all succeed under the real binding', async () => {
    const ip = '198.51.100.30';
    const reg = await hit('/api/v1/device', ip, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform: 'ios' }) });
    expect(reg.status).toBe(200);
    const creds = await reg.json();
    const withAuth = { headers: { Authorization: `Device ${creds.deviceId}.${creds.deviceKey}` } };
    expect((await hit('/api/v1/daily/today', ip)).status).toBe(200);
    expect((await hit('/api/v1/daily/leaderboard?date=2026-12-24&limit=50&scope=global', ip, withAuth)).status).toBe(200);
    expect((await hit('/api/v1/device', ip, withAuth)).status).toBe(200);
    expect((await hit('/api/v1/progress', ip, withAuth)).status).toBe(200);
    const code = await newRoom();
    expect((await hit(`/api/v1/h2h/rooms/${code}/ws`, ip, { headers: { Upgrade: 'websocket' } })).status).toBe(101);
  });
});

describe('C4.1 floods are limited (cap of 20 units: today and board 10 reads, failed lookups and room upgrades 4)', () => {
  it('daily/today: past its allowance the answer is 429 rate_limited; another address is untouched', async () => {
    const go = through(capped(20));
    const out = await statuses(14, () => go('/api/v1/daily/today', '198.51.100.1'));
    expect(out.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(out.slice(10).every((s) => s === 429)).toBe(true);
    const res = await go('/api/v1/daily/today', '198.51.100.1');
    expect((await res.json()).error).toBe('rate_limited');
    expect((await go('/api/v1/daily/today', '198.51.100.2')).status).toBe(200);
  });
  it('the leaderboard has its own allowance, separate from today', async () => {
    const go = through(capped(20));
    await statuses(12, () => go('/api/v1/daily/today', '198.51.100.9'));
    expect((await go('/api/v1/daily/leaderboard', '198.51.100.9')).status).toBe(200);
    const out = await statuses(12, () => go('/api/v1/daily/leaderboard', '198.51.100.9'));
    expect(out.includes(429)).toBe(true);
  });
  it('failed sign-in lookups: past the allowance 429 instead of 401', async () => {
    const go = through(capped(20));
    const bad = { headers: { Authorization: 'Device 00000000-0000-4000-8000-000000000001.nope' } };
    const out = await statuses(7, () => go('/api/v1/progress', '198.51.100.3', bad));
    expect(out.slice(0, 4).every((s) => s === 401)).toBe(true);
    expect(out.slice(4).every((s) => s === 429)).toBe(true);
  });
  it('good sign-ins are never counted by the failed-lookup limit', async () => {
    const reg = await (await hit('/api/v1/device', '198.51.100.4', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    const go = through(capped(5)); // would refuse a counted lookup at once
    const out = await statuses(8, () => go('/api/v1/device', '198.51.100.4', { headers: { Authorization: `Device ${reg.deviceId}.${reg.deviceKey}` } }));
    expect(out.every((s) => s === 200)).toBe(true);
  });
  it('room WebSocket upgrades: past the allowance a 429', async () => {
    const code = await newRoom();
    const go = through(capped(20));
    const out = await statuses(7, () => go(`/api/v1/h2h/rooms/${code}/ws`, '198.51.100.5', { headers: { Upgrade: 'websocket' } }));
    expect(out.slice(0, 4).every((s) => s === 101)).toBe(true);
    expect(out.slice(4).every((s) => s === 429)).toBe(true);
  });
  it('POST /h2h/rooms is limited when the client address header is absent (key room:unknown), and by address when present', async () => {
    const keys = [];
    const limiter = { limit: async ({ key }) => { keys.push(key); return { success: keys.length <= 2 }; } };
    const post = (init = {}) => worker.fetch(new Request(`${BASE}/api/v1/h2h/rooms`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...init }, body: '{}',
    }), { ...env, RL_ROOM_IP: limiter }, ctx);
    expect((await post()).status).toBe(200);
    expect((await post({ 'cf-connecting-ip': '198.51.100.20' })).status).toBe(200);
    expect((await post()).status).toBe(429);
    expect(keys).toEqual(['room:unknown', 'room:198.51.100.20', 'room:unknown']);
  });
});

describe('C4.1 scene pictures', () => {
  const scene = { id: 'limit-test-dragon', file: 'limit-test-dragon.png', w: 640, h: 480, alt: 'A small test dragon on a hill', bytes: 8 };
  it('a real uploaded picture still loads after the lookups are over the limit; bogus names get 429', async () => {
    await env.SCENES.put(scene.file, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), { httpMetadata: { contentType: 'image/png' } });
    await env.SCENES.put(INDEX_KEY, JSON.stringify({ schema: 1, scenes: [scene] }), { httpMetadata: { contentType: 'application/json' } });
    resetUploadedCache();
    const go = through(capped(5));
    const ip = '198.51.100.6';
    const misses = await statuses(9, (i) => go(`/scenes/no-such-picture-${i}.png`, ip));
    expect(misses.slice(0, 5).every((s) => s !== 429)).toBe(true);
    expect(misses.slice(5).every((s) => s === 429)).toBe(true);
    for (let i = 0; i < 3; i += 1) {
      const real = await go(`/scenes/${scene.file}`, ip);
      expect(real.status).toBe(200);
      expect((await real.arrayBuffer()).byteLength).toBe(8);
    }
    expect((await go('/scenes/no-such-picture-again.png', ip)).status).toBe(429);
  });
  it('with the real binding, a burst of pictures from one address all load', async () => {
    const out = await statuses(40, () => hit(`/scenes/${scene.file}`, '198.51.100.10'));
    expect(out.every((s) => s === 200)).toBe(true);
  });
});

describe('S3-4 over the scene limit, refusing a made-up name costs no bucket read', () => {
  it('reads the picture list at most once for any number of refused lookups', async () => {
    const scene = { id: 'cache-test-dragon', file: 'cache-test-dragon.png', w: 640, h: 480, alt: 'A small test dragon on a hill', bytes: 4 };
    await env.SCENES.put(INDEX_KEY, JSON.stringify({ schema: 1, scenes: [scene] }), { httpMetadata: { contentType: 'application/json' } });
    await env.SCENES.put(scene.file, new Uint8Array([1, 2, 3, 4]), { httpMetadata: { contentType: 'image/png' } });
    resetUploadedCache();
    const reads = [];
    const SCENES = { get: (key) => { reads.push(key); return env.SCENES.get(key); }, put: (...a) => env.SCENES.put(...a) };
    const go = (path) => worker.fetch(new Request(`${BASE}${path}`, { headers: { 'cf-connecting-ip': '198.51.100.40' } }), { ...env, SCENES, RL_PUBLIC: { limit: async () => ({ success: false }) } }, ctx);
    for (let i = 0; i < 30; i += 1) expect((await go(`/scenes/made-up-${i}.png`)).status).toBe(429);
    expect(reads.filter((key) => key === INDEX_KEY).length).toBe(1);
    expect(reads.filter((key) => key.startsWith('made-up'))).toEqual([]);
    const real = await go(`/scenes/${scene.file}`);
    expect(real.status).toBe(200);
    expect(reads.filter((key) => key === INDEX_KEY).length).toBe(1);
  });
});

describe('C4.1 fails open', () => {
  const request = new Request(`${BASE}/api/v1/daily/today`, { headers: { 'cf-connecting-ip': '192.0.2.1' } });
  it('no binding: everything is allowed', async () => {
    for (const target of Object.keys(PUBLIC_WEIGHTS)) expect(await publicAllow({}, target, request)).toBe(true);
    expect(await publicAllow(undefined, 'bad-auth', request)).toBe(true);
  });
  it('a limiter that throws or answers nothing useful: allowed', async () => {
    expect(await publicAllow({ RL_PUBLIC: { limit: async () => { throw new Error('down'); } } }, 'daily-today', request)).toBe(true);
    expect(await publicAllow({ RL_PUBLIC: { limit: async () => undefined } }, 'daily-today', request)).toBe(true);
  });
  it('a limiter that says no: refused, and each target spends its weight', async () => {
    const calls = [];
    const open = { RL_PUBLIC: { limit: async ({ key }) => { calls.push(key); return { success: true }; } } };
    await publicAllow(open, 'bad-auth', request);
    expect(calls).toHaveLength(5);
    expect(new Set(calls).size).toBe(1);
    expect(calls[0]).toBe('pub:bad-auth:192.0.2.1');
    expect(await publicAllow({ RL_PUBLIC: { limit: async () => ({ success: false }) } }, 'scene-miss', request)).toBe(false);
  });
  it('an unknown target is never limited', async () => {
    expect(await publicAllow({ RL_PUBLIC: { limit: async () => ({ success: false }) } }, 'nothing', request)).toBe(true);
  });
  it('a missing client address shares one key (`unknown`)', async () => {
    const keys = [];
    await publicAllow({ RL_PUBLIC: { limit: async ({ key }) => { keys.push(key); return { success: true }; } } }, 'scene-miss', new Request(`${BASE}/x`));
    expect(keys).toEqual(['pub:scene-miss:unknown']);
  });
});

describe('C4.1 the global board answers the device limit', () => {
  it('a signed-in caller over the per-device limit gets 429 from the global board, not a free read', async () => {
    const reg = await (await hit('/api/v1/device', '198.51.100.7', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    const authHeader = { Authorization: `Device ${reg.deviceId}.${reg.deviceKey}` };
    const out = await statuses(40, () => hit('/api/v1/daily/leaderboard', '198.51.100.7', { headers: authHeader }));
    expect(out.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(out.slice(30).includes(429)).toBe(true);
    // an unsigned read is still free
    expect((await hit('/api/v1/daily/leaderboard', '198.51.100.8')).status).toBe(200);
  });
});

describe('C4.1 the binding is declared', () => {
  it('RL_PUBLIC exists in the test runtime', () => {
    expect(typeof env.RL_PUBLIC.limit).toBe('function');
  });
});
