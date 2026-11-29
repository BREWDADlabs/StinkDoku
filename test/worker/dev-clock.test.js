import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { DEV_CLOCK_PATH, devClockRoute } from '../../src/worker/dev-clock.js';
import { registerKey } from '../../src/worker/ratelimit.js';
import { nowMs, setTestClockOffset } from '../../src/worker/util.js';
import wrangler from '../../wrangler.toml?raw';

// The two test-only switches of the browser suite app/e2e/challenge*.spec.ts. Both are off
// unless a variable that is never in wrangler.toml is set: the test clock (ALLOW_TEST_CLOCK, which
// this test runtime sets) and the raised registration limit (TEST_REGISTER_PER_MINUTE).
const URL_CLOCK = `https://example.com${DEV_CLOCK_PATH}`;
const OFF = { ...env, ALLOW_TEST_CLOCK: undefined };
const post = (body) => new Request(URL_CLOCK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function call(request, withEnv) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(request, withEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const near = (value, target) => Math.abs(value - target) < 2000;

afterEach(() => setTestClockOffset(env, 0));

describe('the dev clock route', () => {
  it('moves the server clock forward and back, for the Worker and everything that reads nowMs', async () => {
    const res = await call(post({ offsetMs: 541_000 }), env);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.offsetMs).toBe(541_000);
    expect(near(body.now, Date.now() + 541_000)).toBe(true);
    expect(near(nowMs(env), Date.now() + 541_000)).toBe(true);
    expect((await (await call(post({ offsetMs: 0 }), env)).json()).offsetMs).toBe(0);
    expect(near(nowMs(env), Date.now())).toBe(true);
  });

  it('a pinned clock (NOW_OVERRIDE) still wins over the offset', () => {
    setTestClockOffset(env, 60_000);
    expect(nowMs({ ...env, NOW_OVERRIDE: 1234 })).toBe(1234);
  });

  it('refuses an offset that is not a number or is over a day', async () => {
    for (const offsetMs of ['60000', null, Number.NaN, 86_400_001, -86_400_001]) {
      const res = await call(post({ offsetMs }), env);
      expect(res.status, String(offsetMs)).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_offset' });
    }
    expect(near(nowMs(env), Date.now())).toBe(true);
    expect((await call(new Request(URL_CLOCK), env)).status).toBe(404); // POST only
  });
});

describe('without the switch the dev clock does not exist', () => {
  it('the route is the normal 404, the same as any unknown route', async () => {
    expect(await devClockRoute(post({ offsetMs: 1000 }), OFF)).toBeNull();
    const res = await call(post({ offsetMs: 1000 }), OFF);
    const other = await call(new Request('https://example.com/api/v1/no-such-route', { method: 'POST' }), OFF);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
    expect([...res.headers].sort()).toEqual([...other.headers].sort());
  });

  it('the offset cannot be set, and one set elsewhere is not read', () => {
    expect(setTestClockOffset(OFF, 60_000)).toBeNull();
    expect(setTestClockOffset(undefined, 60_000)).toBeNull();
    expect(setTestClockOffset(env, 60_000)).toBe(60_000);
    expect(near(nowMs(OFF), Date.now())).toBe(true);
    expect(near(nowMs({ ...OFF, NOW_OVERRIDE: 1234 }), Date.now())).toBe(true);
  });

  it('no test-only switch is set in wrangler.toml', () => {
    expect(wrangler).not.toMatch(/^\s*(ALLOW_TEST_CLOCK|NOW_OVERRIDE|TEST_REGISTER_PER_MINUTE|BUDGET_TRACE)\s*=/m);
    expect(wrangler).toMatch(/^\s*LIVE_MODE\s*=/m); // the check reads the real file
  });
});

describe('the registration limit key', () => {
  it('is the plain client address unless the test variable asks for more than five a minute', () => {
    expect(registerKey(env, '203.0.113.9')).toBe('203.0.113.9');
    expect(env.TEST_REGISTER_PER_MINUTE).toBeUndefined();
    for (const value of ['5', '4', '0', '-20', 'lots', '', '7.5', '501', null]) {
      expect(registerKey({ TEST_REGISTER_PER_MINUTE: value }, 'ip'), String(value)).toBe('ip');
    }
    expect(registerKey(undefined, 'ip')).toBe('ip');
  });

  it('with the variable, registrations are dealt in turn over keys of five each', () => {
    const keys = Array.from({ length: 40 }, () => registerKey({ TEST_REGISTER_PER_MINUTE: '100' }, 'ip'));
    expect(new Set(keys).size).toBe(20);
    expect(keys.slice(0, 20).sort()).toEqual(keys.slice(20).sort());
    for (const key of keys) expect(key).toMatch(/^ip#\d+$/);
    expect(new Set(Array.from({ length: 12 }, () => registerKey({ TEST_REGISTER_PER_MINUTE: 6 }, 'ip'))).size).toBe(2);
  });

  it('POST /device asks the limiter with that key', async () => {
    const seen = [];
    const limiter = { limit: async ({ key }) => (seen.push(key), { success: true }) };
    const register = (extra) => worker.fetch(new Request('https://example.com/api/v1/device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: '{}' }), { DB: env.DB, RL_REGISTER: limiter, ALLOW_CUSTOM_NICKNAMES: 'false', ...extra });
    expect((await register({})).status).toBe(200);
    expect((await register({ TEST_REGISTER_PER_MINUTE: '100' })).status).toBe(200);
    expect(seen[0]).toBe('203.0.113.9');
    expect(seen[1]).toMatch(/^203\.0\.113\.9#\d+$/);
  });
});
