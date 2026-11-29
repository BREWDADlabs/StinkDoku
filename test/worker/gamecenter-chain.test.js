import { describe, it, expect } from 'vitest';
import { GC_BUNDLE_ID, GameCenterError, signedPayload, verifyCertificateChain, verifyGameCenterIdentity } from '../../src/worker/gamecenter.js';
import { CA_NAME, leafFor, newKey, testAuthority } from './gc-test-pki.js';

// Apple says to check that the key that signed a Game Center identity was itself signed by Apple. The Worker walks the
// downloaded certificate up to Apple's chain: the leaf must be signed by DigiCert's code-signing CA, which must be
// signed by DigiCert Trusted Root G4; the leaf must name Apple Inc. and be inside its validity dates.

const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
// Apple's published keys, as downloaded from static.gc.apple.com/public-key/ on 2026-11-28.
const GC_PROD_12 = fromB64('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'); // valid 2026-03-17 to 2027-05-27
const GC_PROD_10 = fromB64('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'); // valid 2024-03-23 to 2025-05-27
const at = (iso) => Date.parse(iso);
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const code = async (promise) => { try { await promise; return 'ok'; } catch (e) { return e instanceof GameCenterError ? e.code : String(e); } };

describe("Apple's real certificate chain", () => {
  it("accepts Apple's current key inside its dates", async () => {
    const got = await verifyCertificateChain(GC_PROD_12, { now: at('2026-11-28T00:00:00Z') });
    expect(got.spki.length).toBeGreaterThan(200);
    expect(got.notAfter).toBe(at('2027-05-27T23:59:59Z'));
  });
  it('refuses the same key after it expires, and before it starts', async () => {
    expect(await code(verifyCertificateChain(GC_PROD_12, { now: at('2027-05-28T00:00:00Z') }))).toBe('bad_signature');
    expect(await code(verifyCertificateChain(GC_PROD_12, { now: at('2026-03-16T00:00:00Z') }))).toBe('bad_signature');
  });
  it("refuses Apple's older key, which expired in 2025", async () => {
    expect(await code(verifyCertificateChain(GC_PROD_10, { now: at('2026-11-28T00:00:00Z') }))).toBe('bad_signature');
  });
});

describe('a downloaded certificate that is not Apple-signed is refused', () => {
  async function signerWith(cert, key) {
    let n = 0;
    return async (playerId, now = Date.now()) => {
      n += 1;
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, signedPayload(playerId, GC_BUNDLE_ID, now, salt)));
      const publicKeyUrl = `https://static.gc.apple.com/public-key/gc-chain-${Math.random().toString(36).slice(2)}-${n}.cer`;
      return { input: { playerId, publicKeyUrl, signature: b64(sig), salt: b64(salt), timestamp: now }, fetchCert: async () => cert };
    };
  }
  const verify = async (authority, cert, key) => {
    const { input, fetchCert } = await (await signerWith(cert, key))('T:chain');
    return code(verifyGameCenterIdentity(input, { fetchCert, trust: authority.trust }));
  };

  it('accepts a leaf signed by the trusted intermediate (the control case)', async () => {
    const authority = await testAuthority();
    const key = await newKey();
    expect(await verify(authority, await leafFor(authority, key), key)).toBe('ok');
  });
  it('refuses a key the attacker certified with their own CA', async () => {
    const authority = await testAuthority();
    const key = await newKey();
    const attackerCa = await newKey();
    expect(await verify(authority, await leafFor(authority, key, { signedBy: attackerCa }), key)).toBe('bad_signature');
  });
  it('refuses a bare key with no certificate chain at all', async () => {
    const authority = await testAuthority();
    const key = await newKey();
    const selfSigned = await leafFor(authority, key, { signedBy: key });
    expect(await verify(authority, selfSigned, key)).toBe('bad_signature');
  });
  it('refuses an expired certificate and one that is not yet valid', async () => {
    const authority = await testAuthority();
    const key = await newKey();
    const now = Date.now();
    expect(await verify(authority, await leafFor(authority, key, { notBefore: now - 3e10, notAfter: now - 1000 }), key)).toBe('bad_signature');
    expect(await verify(authority, await leafFor(authority, key, { notBefore: now + 3600e3, notAfter: now + 3e10 }), key)).toBe('bad_signature');
  });
  it('refuses a properly chained certificate issued to someone other than Apple', async () => {
    const authority = await testAuthority();
    const key = await newKey();
    const other = await leafFor(authority, key, { subject: { org: 'Someone Else LLC', cn: 'Someone Else LLC' } });
    expect(await verify(authority, other, key)).toBe('bad_signature');
  });
  it('refuses a certificate changed after it was signed', async () => {
    const authority = await testAuthority();
    const key = await newKey();
    expect(await verify(authority, await leafFor(authority, key, { tamper: true }), key)).toBe('bad_signature');
  });
  it('refuses an intermediate that the trusted root did not sign', async () => {
    const authority = await testAuthority();
    const stranger = await testAuthority();
    const key = await newKey();
    // Same intermediate name, different root: the leaf chains to the stranger's intermediate, not to ours.
    const leaf = await leafFor(stranger, key);
    expect(CA_NAME.cn).toBe('Test Code Signing CA');
    expect(await verify({ trust: { ...authority.trust, intermediates: [stranger.caCert] } }, leaf, key)).toBe('bad_signature');
  });
});
