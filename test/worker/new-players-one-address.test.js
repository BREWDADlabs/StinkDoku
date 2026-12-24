// A class or a carrier network of brand-new players must not be refused: 100 players behind ONE address register and
// create rooms within a minute (and within three) without a 429. The per-address limits are read from wrangler.toml,
// so the numbers below are the declared ones. The per-device caps stay: one device cannot go past 30 calls a minute.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import wranglerToml from '../../wrangler.toml?raw';

const BASE = 'https://example.com/api/v1';
const ctx = { waitUntil() {}, passThroughOnException() {} };

function declared(name) {
  const block = new RegExp(`\\[\\[ratelimits\\]\\]\\nname = "${name}"\\nnamespace_id = "\\d+"\\n\\s*\\[ratelimits\\.simple\\]\\n\\s*limit = (\\d+)\\n\\s*period = (\\d+)`).exec(wranglerToml);
  return block ? { limit: Number(block[1]), period: Number(block[2]) } : null;
}

// A counting limiter with the declared limit and period, fixed windows on a virtual clock.
function windowed(spec, clock) {
  const counts = new Map();
  return { limit: async ({ key }) => {
    const slot = `${Math.floor(clock.t / spec.period)}|${key}`;
    counts.set(slot, (counts.get(slot) || 0) + 1);
    return { success: counts.get(slot) <= spec.limit };
  } };
}

async function run(path, label, spreadS, count = 100) {
  const clock = { t: 0 };
  const registerSpec = declared('RL_REGISTER_IP');
  const roomSpec = declared('RL_ROOM_IP');
  const e = { ...env, RL_REGISTER_IP: windowed(registerSpec, clock), RL_ROOM_IP: windowed(roomSpec, clock) };
  let limited = 0;
  for (let i = 0; i < count; i += 1) {
    clock.t = (i / count) * spreadS;
    const res = await worker.fetch(new Request(`${BASE}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.50' }, body: JSON.stringify(path === '/device' ? { platform: 'ios' } : { n: 6 }),
    }), e, ctx);
    if (res.status === 429) limited += 1;
  }
  console.log(`${label}: ${count} requests from one address within ${spreadS} s -> ${limited} refused`);
  return limited;
}

describe('the per-address limits are declared', () => {
  it('RL_REGISTER_IP and RL_ROOM_IP allow at least 100 a minute', () => {
    for (const name of ['RL_REGISTER_IP', 'RL_ROOM_IP']) {
      const spec = declared(name);
      expect(spec, name).toBeTruthy();
      expect(spec.limit * (60 / spec.period)).toBeGreaterThanOrEqual(100);
    }
  });
});

describe('100 brand-new players behind one address', () => {
  for (const [path, what] of [['/device', 'register'], ['/h2h/rooms', 'create a room']]) {
    for (const seconds of [60, 180]) {
      it(`all ${what} within ${seconds} s with no 429`, async () => {
        expect(await run(path, what, seconds)).toBe(0);
      }, 120_000);
    }
  }
  it('with the real bindings, 100 registrations and 100 room creations from one address in a burst all succeed', async () => {
    const post = (path, ip) => SELF.fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, body: '{}' });
    let refused = 0;
    for (let i = 0; i < 100; i += 1) if ((await post('/device', '203.0.113.51')).status === 429) refused += 1;
    for (let i = 0; i < 100; i += 1) if ((await post('/h2h/rooms', '203.0.113.52')).status === 429) refused += 1;
    expect(refused).toBe(0);
  }, 120_000);
  it('a flood from one address is still refused past the limit (registration and rooms)', async () => {
    const limit = declared('RL_REGISTER_IP').limit;
    expect(await run('/device', 'flood register', 10, limit + 30)).toBe(30);
    expect(await run('/h2h/rooms', 'flood rooms', 10, declared('RL_ROOM_IP').limit + 30)).toBe(30);
  }, 120_000);
});

describe('the per-device cap holds', () => {
  it('one device making 40 calls in a minute is refused after 30', async () => {
    const reg = await (await SELF.fetch(`${BASE}/device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.60' }, body: '{}' })).json();
    const out = [];
    for (let i = 0; i < 40; i += 1) {
      out.push((await SELF.fetch(`${BASE}/device`, { headers: { Authorization: `Device ${reg.deviceId}.${reg.deviceKey}`, 'cf-connecting-ip': '203.0.113.60' } })).status);
    }
    expect(out.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(out.slice(30).every((s) => s === 429)).toBe(true);
  });
  it('without the new bindings the old per-address limits still apply (the code can ship first)', async () => {
    const clock = { t: 0 };
    const e = { ...env, RL_REGISTER: windowed({ limit: 5, period: 60 }, clock), RL_CHALLENGE: windowed({ limit: 10, period: 60 }, clock) };
    delete e.RL_REGISTER_IP;
    delete e.RL_ROOM_IP;
    const statuses = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await worker.fetch(new Request(`${BASE}/device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.70' }, body: '{}' }), e, ctx)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
    const rooms = [];
    for (let i = 0; i < 12; i += 1) rooms.push((await worker.fetch(new Request(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.71' }, body: '{}' }), e, ctx)).status);
    expect(rooms.filter((s) => s === 429)).toHaveLength(2);
  });
});
