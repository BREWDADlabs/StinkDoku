// Two different players behind one home connection (one IPv6 /64, each phone with its own address inside it) against the
// per-address limits keyed on the /64. A counting stand-in for the Workers rate-limit binding keeps the real numbers of
// wrangler.toml (RL_REGISTER_IP 120 a minute, RL_ROOM_IP 120, RL_DEVICE 30 per device).
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { createDevice } from '../../src/worker/auth.js';
import { syncPayload } from './compat-fixtures/tag-sync-builder.mjs';

const BASE = 'https://example.com/api/v1';
const PHONE_A = '2001:db8:77:5:a1b2:c3d4:e5f6:1';
const PHONE_B = '2001:db8:77:5:9999:8888:7777:2'; // same /64, another address
const OTHER_HOME = '2001:db8:77:6:a1b2:c3d4:e5f6:1';

function counting(limit) {
  const used = new Map();
  return { used, limit: async ({ key }) => { const n = (used.get(key) || 0) + 1; used.set(key, n); return { success: n <= limit }; } };
}
function makeEnv() {
  return { ...env, RL_REGISTER_IP: counting(120), RL_ROOM_IP: counting(120), RL_DEVICE: counting(30), ALLOW_CUSTOM_NICKNAMES: 'false' };
}
// The register request of the tag's apiRoutes.createDevice: { nickname?, platform? } with no sign-in.
const register = (fakeEnv, ip, body = { platform: 'ios' }) => worker.fetch(new Request(`${BASE}/device`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body),
}), fakeEnv);

describe('two players on one IPv6 /64 each keep a normal allowance', () => {
  it('both can register, and so can the third and fourth family member, like four devices behind one IPv4 address', async () => {
    const fakeEnv = makeEnv();
    const statuses = [];
    for (const ip of [PHONE_A, PHONE_B, '2001:db8:77:5::31', '2001:db8:77:5::32']) statuses.push((await register(fakeEnv, ip)).status);
    expect(statuses).toEqual([200, 200, 200, 200]);
  });

  it('refuses only the 121st registration in a minute from that connection (a class of new players fits)', async () => {
    const fakeEnv = makeEnv();
    const statuses = [];
    for (let i = 0; i < 121; i += 1) statuses.push((await register(fakeEnv, `2001:db8:77:5::${i + 1}`)).status);
    expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true);
    expect(statuses[120]).toBe(429);
    expect((await register(fakeEnv, OTHER_HOME)).status).toBe(200); // another home is not affected
  });

  it('keeps sync on a per-device allowance that does not depend on the address at all', async () => {
    const fakeEnv = makeEnv();
    const a = await createDevice(env, 'Compat Phone A');
    const b = await createDevice(env, 'Compat Phone B');
    const body = JSON.stringify({ progress: syncPayload({ campaignVersion: 3, unlocked: 2, levels: { 1: { done: true, stars: 3, seconds: 40 } }, stats: { games: 1, stars: 3, bestStreak: 1, totalTime: 40, wins: 1 } }, {}, { stats: {} }, 1_766_500_000_000), seq: 0, delta: true });
    const sync = (device, ip) => worker.fetch(new Request(`${BASE}/progress`, {
      method: 'PUT', body,
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip, Authorization: `Device ${device.deviceId}.${device.deviceKey}` },
    }), fakeEnv);
    for (let i = 0; i < 20; i += 1) {
      expect((await sync(a, PHONE_A)).status).toBe(200);
      expect((await sync(b, PHONE_B)).status).toBe(200);
    }
    const keys = [...fakeEnv.RL_DEVICE.used.keys()];
    expect(keys.sort()).toEqual([a.deviceId, b.deviceId].sort());
  });

  it('lets two players behind the /64 each create friend rooms (120 a minute for the connection)', async () => {
    const fakeEnv = makeEnv();
    const create = (ip) => worker.fetch(new Request(`${BASE}/h2h/rooms`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ n: 6 }),
    }), fakeEnv);
    for (let i = 0; i < 3; i += 1) {
      expect((await create(PHONE_A)).status).toBe(200);
      expect((await create(PHONE_B)).status).toBe(200);
    }
  });
});
