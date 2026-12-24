// S3-1: what the failed-sign-in limit does and does not do. It answers 429 instead of 401 once an address has made too
// many failed lookups; it never refuses a valid credential, and it does not save the lookup (the credential is checked
// first, so a real player at a busy address is never turned away). Guessing a 256-bit key is not made practical by this
// or hindered by it; the limit keeps floods of wrong credentials from being answered as ordinary 401s.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { mkDevice } from './break-room-kit.js';

const ctx = { waitUntil() {}, passThroughOnException() {} };
function run(headers) {
  const lookups = { n: 0 };
  const DB = { prepare: (sql) => { if (/from devices d/.test(sql)) lookups.n += 1; return env.DB.prepare(sql); }, batch: (s) => env.DB.batch(s) };
  const e = { ...env, DB, RL_PUBLIC: { limit: async () => ({ success: false }) } };
  return worker.fetch(new Request('https://example.com/api/v1/progress', { headers: { 'cf-connecting-ip': '198.51.100.99', ...headers } }), e, ctx).then((res) => ({ status: res.status, lookups: lookups.n }));
}

describe('S3-1 failed sign-in limit', () => {
  it('over the limit, a valid credential still works', async () => {
    const d = await mkDevice('Bad Auth');
    expect((await run({ Authorization: `Device ${d.deviceId}.${d.deviceKey}` })).status).toBe(200);
  });
  it('over the limit, a wrong credential gets 429 and cost the same single lookup as a 401 would', async () => {
    const d = await mkDevice('Bad Auth');
    const res = await run({ Authorization: `Device ${d.deviceId}.wrong` });
    expect(res).toEqual({ status: 429, lookups: 1 });
  });
});
