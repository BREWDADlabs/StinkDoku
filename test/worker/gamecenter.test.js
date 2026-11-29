import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { claimPlatformRoute } from '../../src/worker/identity.js';
import {
  GC_BUNDLE_ID, GameCenterError, gcIdentityHash, isAppleKeyUrl, signedPayload, spkiFromCertificate, verifyGameCenterIdentity,
} from '../../src/worker/gamecenter.js';

const BASE = 'https://example.com/api/v1';
let keyCount = 0;

// ---- a fake "Apple" signer: a real RSA key wrapped in a minimal X.509-shaped DER certificate ----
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
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.20.0.${ip}` },
    body: JSON.stringify(nickname == null ? {} : { nickname }),
  });
  return res.json();
}
const auth = (d) => ({ Authorization: `Device ${d.deviceId}.${d.deviceKey}` });
async function req(method, path, d, body) {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(d ? auth(d) : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const playerOf = async (d) => (await env.DB.prepare('select player_id from devices where id = ?').bind(d.deviceId).first()).player_id;
async function claim(d, identity, signer) {
  const res = await claimPlatformRoute(
    new Request(`${BASE}/link/platform`, { method: 'POST', headers: { ...auth(d), 'Content-Type': 'application/json' }, body: JSON.stringify(identity) }),
    env, Date.now(), { fetchCert: signer.fetchCert });
  return { status: res.status, body: await res.json() };
}
const rowsFor = async (id) => (await env.DB.prepare('select player_id from platform_identities where id_hash = ?').bind(await gcIdentityHash(id)).all()).results;
const stats = async (d) => (await req('GET', '/progress', d)).body.progress.stats;
const blob = (games, wins, level) => ({
  v: 1, c: 3, unlocked: level, levels: { [level]: { stars: 3, seconds: 40 } },
  stats: { games, stars: games * 2, bestStreak: games, totalTime: games * 30, wins }, settings: {}, settingsUpdatedAt: 0, updatedAt: 1,
});

describe('Game Center signature check', () => {
  it('accepts Apple-style signatures (SHA-256 and SHA-1) and hashes the verified id', async () => {
    for (const hash of ['SHA-256', 'SHA-1']) {
      const signer = await makeSigner(hash);
      const got = await verifyGameCenterIdentity(await signer.identity('T:abc'), { fetchCert: signer.fetchCert });
      expect(got).toBe(await gcIdentityHash('T:abc'));
      expect(got).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('rejects a forged id, another app, a tampered signature, a stale one and a non-Apple key URL', async () => {
    const signer = await makeSigner();
    const good = await signer.identity('T:abc');
    const code = async (input, opts = {}) => {
      try { await verifyGameCenterIdentity(input, { fetchCert: signer.fetchCert, ...opts }); return 'ok'; } catch (e) { return e instanceof GameCenterError ? e.code : 'other'; }
    };
    expect(await code({ ...good, playerId: 'T:victim' })).toBe('bad_signature');
    expect(await code(good, { bundleId: 'com.example.other' })).toBe('bad_signature');
    expect(await code(await signer.identity('T:abc', { tamper: true }))).toBe('bad_signature');
    expect(await code(await signer.identity('T:abc', { now: Date.now() - 3600_000 }))).toBe('stale_signature');
    expect(await code({ ...good, publicKeyUrl: 'https://evil.example.com/key.cer' })).toBe('bad_identity');
    expect(await code({ ...good, publicKeyUrl: 'http://static.gc.apple.com/k.cer' })).toBe('bad_identity');
    expect(await code({ ...good, signature: '' })).toBe('bad_identity');
    const other = await makeSigner(); // a different key signing: must not verify against the first cert
    expect(await code(await other.identity('T:abc'))).toBe('bad_signature');
  });

  it('only trusts https apple.com .cer URLs', () => {
    expect(isAppleKeyUrl('https://static.gc.apple.com/public-key/gc-prod-10.cer')).toBe(true);
    expect(isAppleKeyUrl('https://apple.com.evil.test/x.cer')).toBe(false);
    expect(isAppleKeyUrl('https://static.gc.apple.com@evil.test/x.cer')).toBe(false);
    expect(isAppleKeyUrl('https://static.gc.apple.com/x.html')).toBe(false);
  });

  it('reads the public key out of a certificate and fails cleanly on junk', async () => {
    const signer = await makeSigner();
    expect(spkiFromCertificate(await signer.fetchCert()).length).toBeGreaterThan(200);
    expect(() => spkiFromCertificate(Uint8Array.of(1, 2, 3))).toThrow();
  });
});

describe('POST /link/platform (Game Center auto-sync)', () => {
  it('first sign-in just remembers the account; nothing is merged and no raw id is stored', async () => {
    const signer = await makeSigner();
    const a = await newDevice('Puffy Snortwing 42');
    const res = await claim(a, await signer.identity('T:first'), signer);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ linked: true, merged: false, firstLink: true, deviceCount: 1 });
    const rows = (await env.DB.prepare('select * from platform_identities').all()).results;
    expect(JSON.stringify(rows)).not.toContain('T:first');
    // Same device again, and again: no change.
    const again = await claim(a, await signer.identity('T:first'), signer);
    expect(again.body).toMatchObject({ merged: false, firstLink: false, deviceCount: 1 });
  });

  it('two devices on the same Game Center account merge into one player, once, with nothing double-counted', async () => {
    const signer = await makeSigner();
    const iphone = await newDevice('Puffy Snortwing 42');
    const ipad = await newDevice('Snorty Chompsnout 11');
    const pIphone = await playerOf(iphone);
    const pIpad = await playerOf(ipad);
    const day = new Date().toISOString().slice(0, 10);

    // Different progress on each device, plus daily results on a shared date and on separate dates.
    await req('PUT', '/progress', iphone, { progress: blob(10, 7, 12) });
    await req('PUT', '/progress', ipad, { progress: blob(4, 2, 20) });
    const result = (player, date, ms) => env.DB.prepare(
      'insert into daily_results (player_id, date, elapsed_ms, client_ms, hints, mistakes, submitted_at, flagged) values (?, ?, ?, null, 0, 0, 1000, 0)'
    ).bind(player, date, ms).run();
    await result(pIphone, day, 90_000); await result(pIphone, '2026-01-01', 50_000);
    await result(pIpad, day, 60_000); await result(pIpad, '2026-01-02', 70_000);

    expect((await claim(iphone, await signer.identity('T:me'), signer)).body.merged).toBe(false);
    const merged = await claim(ipad, await signer.identity('T:me'), signer);
    expect(merged.status).toBe(200);
    expect(merged.body).toMatchObject({ linked: true, merged: true, deviceCount: 2, nickname: 'Puffy Snortwing 42' });

    // One player now owns both devices; the iPad's old player is gone.
    expect(await playerOf(ipad)).toBe(pIphone);
    expect(await playerOf(iphone)).toBe(pIphone);
    expect(await env.DB.prepare('select 1 from players where id = ?').bind(pIpad).first()).toBeNull();

    // Stats are the sum exactly once; best level and unlock are the max; both histories survive.
    const s = await stats(iphone);
    expect(s).toMatchObject({ games: 14, wins: 9, bestStreak: 10, totalTime: 420, stars: 28 });
    expect((await req('GET', '/progress', ipad)).body.progress.unlocked).toBe(20);
    const results = (await env.DB.prepare('select date, elapsed_ms from daily_results where player_id = ? order by date').bind(pIphone).all()).results;
    expect(results).toEqual([{ date: '2026-01-01', elapsed_ms: 50_000 }, { date: '2026-01-02', elapsed_ms: 70_000 }, { date: day, elapsed_ms: 60_000 }]);

    // Repeating the sign-in on either device, or a normal delta sync, changes nothing.
    await claim(ipad, await signer.identity('T:me'), signer);
    await claim(iphone, await signer.identity('T:me'), signer);
    await req('PUT', '/progress', ipad, { progress: { ...blob(0, 0, 20), stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 } } });
    expect(await stats(ipad)).toEqual(s);
    expect((await rowsFor('T:me')).length).toBe(1);
    expect((await req('GET', '/link/devices', iphone)).body.devices.length).toBe(2);
  });

  it('keeps the friends of both players and does not make anyone their own friend', async () => {
    const signer = await makeSigner();
    const a = await newDevice(); const b = await newDevice(); const f1 = await newDevice(); const f2 = await newDevice();
    const [pa, pb, p1, p2] = await Promise.all([a, b, f1, f2].map(playerOf));
    const edge = (x, y) => env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(x, y).run();
    await edge(pa, p1); await edge(p1, pa); await edge(pb, p2); await edge(p2, pb); await edge(pa, pb); await edge(pb, pa);
    await claim(a, await signer.identity('T:friends'), signer);
    await claim(b, await signer.identity('T:friends'), signer);
    const mine = (await env.DB.prepare('select friend_id from friends where player_id = ? order by friend_id').bind(pa).all()).results.map((r) => r.friend_id);
    expect(mine.sort()).toEqual([p1, p2].sort());
    expect((await env.DB.prepare('select count(*) as c from friends where friend_id = ? or player_id = ?').bind(pb, pb).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from friends where player_id = friend_id').first()).c).toBe(0);
  });

  it('a claim with a bad signature never merges or stores anything (a friend cannot take over a friend)', async () => {
    const signer = await makeSigner();
    const victim = await newDevice();
    const attacker = await newDevice();
    await claim(victim, await signer.identity('T:victim'), signer);
    const forged = { ...(await signer.identity('T:attacker')), playerId: 'T:victim' }; // knows the id, cannot sign it
    const res = await claim(attacker, forged, signer);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('bad_signature');
    expect(await playerOf(attacker)).not.toBe(await playerOf(victim));
    expect((await rowsFor('T:victim')).length).toBe(1);
    expect((await rowsFor('T:attacker')).length).toBe(0);
  });

  it('refuses a device already tied to a different Game Center account', async () => {
    const signer = await makeSigner();
    const a = await newDevice(); const b = await newDevice();
    await claim(a, await signer.identity('T:one'), signer);
    await claim(b, await signer.identity('T:two'), signer);
    const res = await claim(a, await signer.identity('T:two'), signer);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('platform_mismatch');
    expect(await playerOf(a)).not.toBe(await playerOf(b));
  });

  it('devices already linked by a code are a no-op, and a code link carries the Game Center account along', async () => {
    const signer = await makeSigner();
    const a = await newDevice(); const b = await newDevice(); const c = await newDevice();
    const code = (await req('POST', '/link/code', a)).body.code;
    expect((await req('POST', '/link/join', b, { code })).status).toBe(200);
    await claim(a, await signer.identity('T:code'), signer);
    const same = await claim(b, await signer.identity('T:code'), signer);
    expect(same.body).toMatchObject({ merged: false, firstLink: false, deviceCount: 2 });

    // c has its own account; a code link into a's player: a's account stays, c's is dropped (one per platform).
    await claim(c, await signer.identity('T:other'), signer);
    const code2 = (await req('POST', '/link/code', a)).body.code;
    expect((await req('POST', '/link/join', c, { code: code2 })).status).toBe(200);
    const ids = (await env.DB.prepare('select player_id from platform_identities where player_id = ?').bind(await playerOf(a)).all()).results;
    expect(ids.length).toBe(1);
  });

  it('a code link moves a Game Center account onto the player that survives', async () => {
    const signer = await makeSigner();
    const a = await newDevice(); const b = await newDevice();
    await claim(b, await signer.identity('T:moves'), signer);
    const code = (await req('POST', '/link/code', a)).body.code;
    expect((await req('POST', '/link/join', b, { code })).status).toBe(200);
    expect((await rowsFor('T:moves'))).toEqual([{ player_id: await playerOf(a) }]);
    // …so signing in on a later device recognizes the merged player.
    const c = await newDevice();
    const res = await claim(c, await signer.identity('T:moves'), signer);
    expect(res.body).toMatchObject({ merged: true, deviceCount: 3 });
  });

  it('rejects an unknown platform, a missing signature and a banned device; delete-my-data clears the account', async () => {
    const signer = await makeSigner();
    const a = await newDevice();
    expect((await claim(a, { ...(await signer.identity('T:x')), platform: 'android' }, signer)).body.error).toBe('bad_platform');
    expect((await claim(a, { platform: 'ios' }, signer)).body.error).toBe('bad_identity');
    await claim(a, await signer.identity('T:gone'), signer);
    expect((await req('DELETE', '/device', a)).status).toBe(200);
    expect((await rowsFor('T:gone')).length).toBe(0);
    const b = await newDevice();
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(await playerOf(b)).run();
    expect((await claim(b, await signer.identity('T:b'), signer)).status).toBe(403);
  });

  it('reports 503 when Apple\'s certificate cannot be fetched, and is rate limited', async () => {
    const signer = await makeSigner();
    const a = await newDevice();
    const down = await claimPlatformRoute(
      new Request(`${BASE}/link/platform`, { method: 'POST', headers: { ...auth(a), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(await signer.identity('T:down')), publicKeyUrl: 'https://static.gc.apple.com/public-key/down.cer' }) }),
      env, Date.now(), { fetchCert: async () => { throw new Error('offline'); } });
    expect(down.status).toBe(503);
    const denied = await claimPlatformRoute(
      new Request(`${BASE}/link/platform`, { method: 'POST', headers: auth(a), body: '{}' }),
      { ...env, RL_LINK_JOIN: { limit: async () => ({ success: false }) } });
    expect(denied.status).toBe(429);
  });
});
