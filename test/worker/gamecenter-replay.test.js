import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { claimPlatformRoute } from '../../src/worker/identity.js';
import worker from '../../src/worker/index.js';
import { GC_BUNDLE_ID, gcIdentityHash, signedPayload } from '../../src/worker/gamecenter.js';

const BASE = 'https://example.com/api/v1';
let keyCount = 0;

// ---- a fake "Apple" signer (the same as in gamecenter.test.js): a real RSA key wrapped in a minimal X.509-shaped DER certificate ----
const der = (tag, ...parts) => {
  const body = parts.reduce((all, part) => { const out = new Uint8Array(all.length + part.length); out.set(all); out.set(part, all.length); return out; }, new Uint8Array());
  const len = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Uint8Array.from([tag, ...len, ...body]);
};
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fakeCert = (spki) => der(0x30, der(0x30,
  der(0xa0, der(0x02, Uint8Array.of(2))), der(0x02, Uint8Array.of(1)), der(0x30), der(0x30), der(0x30), der(0x30), spki));

async function makeSigner(hash = 'SHA-256') {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const cert = fakeCert(spki);
  keyCount += 1;
  const KEY_URL = `https://static.gc.apple.com/public-key/gc-test-${keyCount}.cer`; // the Worker caches certificates by URL
  return {
    fetchCert: async () => cert,
    async identity(playerId, { now = Date.now(), bundleId = GC_BUNDLE_ID, tamper = false } = {}) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const data = signedPayload(playerId, bundleId, now, salt);
      const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, data));
      if (tamper) signature[5] ^= 1;
      return { platform: 'ios', playerId, publicKeyUrl: KEY_URL, signature: b64(signature), salt: b64(salt), timestamp: now };
    },
  };
}

let ip = 0;
async function newDevice(nickname) {
  ip += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.21.0.${ip}` },
    body: JSON.stringify(nickname == null ? {} : { nickname }),
  });
  return res.json();
}
const auth = (d) => ({ Authorization: `Device ${d.deviceId}.${d.deviceKey}` });
const playerOf = async (d) => (await env.DB.prepare('select player_id from devices where id = ?').bind(d.deviceId).first()).player_id;
async function claim(d, identity, signer) {
  const res = await claimPlatformRoute(
    new Request(`${BASE}/link/platform`, { method: 'POST', headers: { ...auth(d), 'Content-Type': 'application/json' }, body: JSON.stringify(identity) }),
    env, Date.now(), { fetchCert: signer.fetchCert });
  return { status: res.status, body: await res.json() };
}

// A signed Game Center identity is accepted within a 10-minute window. Before this, the salt was not remembered, so a
// captured payload could be sent again by anyone in that window (to another device, to merge it into the account).
// Now each accepted (account, salt, timestamp) is remembered for the window and a second use is refused.
describe('a Game Center identity is accepted once', () => {
  it('the same signed payload sent again is refused, from the same device or another one, and merges nothing', async () => {
    const signer = await makeSigner();
    const owner = await newDevice();
    const thief = await newDevice();
    const identity = await signer.identity('T:replay');
    expect((await claim(owner, identity, signer)).status).toBe(200);
    const again = await claim(owner, identity, signer);
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('stale_signature');
    const replay = await claim(thief, identity, signer);
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe('stale_signature');
    expect(await playerOf(thief)).not.toBe(await playerOf(owner));
  });

  it('a fresh signature from the same account (a new salt) is still accepted', async () => {
    const signer = await makeSigner();
    const a = await newDevice();
    expect((await claim(a, await signer.identity('T:fresh'), signer)).status).toBe(200);
    expect((await claim(a, await signer.identity('T:fresh'), signer)).status).toBe(200);
  });

  it('a refused signature is not remembered, so it cannot block the real one', async () => {
    const signer = await makeSigner();
    const a = await newDevice();
    const identity = await signer.identity('T:block');
    const forged = { ...identity, signature: (await signer.identity('T:block', { tamper: true })).signature };
    expect((await claim(a, forged, signer)).status).toBe(400);
    expect((await claim(a, identity, signer)).status).toBe(200);
  });

  it('stores no Game Center id, and the scheduled cleanup deletes what has run out', async () => {
    const signer = await makeSigner();
    const a = await newDevice();
    expect((await claim(a, await signer.identity('T:stored'), signer)).status).toBe(200);
    const rows = (await env.DB.prepare('select * from gc_claims').all()).results;
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('T:stored');
    expect(JSON.stringify(rows)).not.toContain(await gcIdentityHash('T:stored'));
    await env.DB.prepare("insert into gc_claims (claim_hash, expires_at) values ('old', ?)").bind(Date.now() - 1000).run();
    await worker.scheduled({ cron: '*/15 * * * *' }, env, { waitUntil() {} });
    expect(await env.DB.prepare("select 1 from gc_claims where claim_hash = 'old'").first()).toBeNull();
    expect((await env.DB.prepare('select count(*) as c from gc_claims').first()).c).toBe(rows.length);
  });
});
