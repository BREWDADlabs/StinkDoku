import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { dailyStartRoute, isAcceptableStartDate } from '../../src/worker/daily.js';
import { signToken, verifyToken } from '../../src/worker/token.js';
import { nowMs } from '../../src/worker/util.js';

const BASE = 'https://example.com/api/v1';
const today = () => new Date().toISOString().slice(0, 10);

let clientIp = 0;
async function makeDevice() {
  // Distinct client IP per call so RL_REGISTER (5/min per IP) never trips.
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.0.0.${clientIp}` },
    body: '{}',
  });
  return res.json();
}

function startRequest(created, date, headers = {}) {
  return new Request(`${BASE}/daily/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Device ${created.deviceId}.${created.deviceKey}`,
      ...headers,
    },
    body: JSON.stringify({ date }),
  });
}

describe('POST /api/v1/daily/start', () => {
  it('is idempotent — same startedAt and token on repeat', async () => {
    const created = await makeDevice();
    const first = await (await SELF.fetch(startRequest(created, today()))).json();
    const second = await (await SELF.fetch(startRequest(created, today()))).json();
    expect(first.date).toBe(today());
    expect(typeof first.startToken).toBe('string');
    expect(second.startedAt).toBe(first.startedAt);
    expect(second.startToken).toBe(first.startToken);
  });

  it('rejects a non-today date with 400 wrong_date', async () => {
    const created = await makeDevice();
    const res = await SELF.fetch(startRequest(created, '2020-01-01'));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('wrong_date');
  });

  it('requires auth (401)', async () => {
    const res = await SELF.fetch(`${BASE}/daily/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: today() }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 500 (not a crash) when TOKEN_SECRET is missing', async () => {
    const created = await makeDevice();
    const res = await dailyStartRoute(startRequest(created, today()), { DB: env.DB }, Date.now());
    expect(res.status).toBe(500);
  });

  it('uses the injected clock for the date window', async () => {
    const created = await makeDevice();
    const pinned = Date.parse('2026-11-03T00:05:00Z');
    const res = await dailyStartRoute(startRequest(created, '2026-11-02'), env, pinned);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.date).toBe('2026-11-02');
    expect(body.startedAt).toBe(pinned);
  });
});

describe('start date window', () => {
  it('allows today always and yesterday only in the first 10 UTC minutes', () => {
    const now = Date.parse('2026-11-03T00:05:00Z');
    expect(isAcceptableStartDate('2026-11-03', now)).toBe(true);
    expect(isAcceptableStartDate('2026-11-02', now)).toBe(true);
    expect(isAcceptableStartDate('2026-11-02', Date.parse('2026-11-03T00:15:00Z'))).toBe(false);
    expect(isAcceptableStartDate('2026-11-01', now)).toBe(false);
    expect(isAcceptableStartDate('nonsense', now)).toBe(false);
  });
});

describe('start tokens', () => {
  it('signs and verifies a round trip', async () => {
    const token = await signToken('secret', 'dev-1', '2026-11-02', 12345);
    expect(token).toMatch(/^v1\.dev-1\.2026-11-02\.12345\.[A-Za-z0-9_-]+$/);
    expect(await verifyToken('secret', token)).toEqual({ deviceId: 'dev-1', date: '2026-11-02', startedAt: 12345 });
  });

  it('rejects a tampered token', async () => {
    const token = await signToken('secret', 'dev-1', '2026-11-02', 12345);
    expect(await verifyToken('secret', token.replace('.12345.', '.99999.'))).toBeNull();
    const parts = token.split('.');
    parts[4] = parts[4].slice(0, -1) + (parts[4].endsWith('A') ? 'B' : 'A');
    expect(await verifyToken('secret', parts.join('.'))).toBeNull();
  });

  it('rejects a token signed with a different secret', async () => {
    const token = await signToken('other', 'dev-1', '2026-11-02', 12345);
    expect(await verifyToken('secret', token)).toBeNull();
  });

  it("binds the deviceId — another device's token fails", async () => {
    const token = await signToken('secret', 'dev-1', '2026-11-02', 12345);
    expect((await verifyToken('secret', token)).deviceId).toBe('dev-1');
    expect(await verifyToken('secret', token.replace('dev-1', 'dev-2'))).toBeNull();
  });
});

describe('nowMs', () => {
  it('honors ALLOW_TEST_CLOCK + NOW_OVERRIDE, else real time', () => {
    expect(nowMs({ ALLOW_TEST_CLOCK: 'true', NOW_OVERRIDE: '12345' })).toBe(12345);
    expect(nowMs({ ALLOW_TEST_CLOCK: 'false', NOW_OVERRIDE: '12345' })).toBeGreaterThan(1_600_000_000_000);
    expect(nowMs({})).toBeGreaterThan(1_600_000_000_000);
  });
});
