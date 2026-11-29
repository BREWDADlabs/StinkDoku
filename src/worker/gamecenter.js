// Apple Game Center identity verification (cross-device auto-sync).
//
// Merging two players because "the same Game Center account signed in" is only safe if the
// server can tell the account really signed in. The player id alone is not proof: a Game
// Center friend's id is visible to the app, so anyone could claim it. Apple therefore signs
// (team player id + bundle id + timestamp + salt) with a key whose certificate it publishes.
// We check that signature here and only then derive the identity hash we store.
//
// What is and is not stored: the team player id is used in memory for the check and is never
// written anywhere. Only `gcIdentityHash()` of it is stored (migrations/0007).
//
// Trust: the certificate is fetched over HTTPS from an apple.com host, and then checked as Apple's server
// documentation asks: it must be signed by the CA Apple's keys are issued under, that CA must be signed by the pinned
// root (appleTrust.js), its subject must be Apple Inc., and it must be inside its validity dates. A certificate that
// fails any of these is refused like a bad signature (`verifyCertificateChain`).
//
// Replay: a signature is good for SIGNATURE_MAX_AGE_MS around its timestamp. Each accepted one is
// remembered for that time (`rememberClaim`, table gc_claims) and a second use is refused.

import { APPLE_GC_TRUST } from './appleTrust.js';
import { sha256Hex } from './auth.js';

export const GC_BUNDLE_ID = 'com.brewdadlabs.stinkdoku';
export const SIGNATURE_MAX_AGE_MS = 10 * 60 * 1000;
const MAX_CERT_BYTES = 16 * 1024;
const encoder = new TextEncoder();
const certCache = new Map(); // publicKeyUrl -> { spki: Uint8Array, notAfter: ms } (only certificates that passed the chain check)

export class GameCenterError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // 'bad_identity' | 'bad_signature' | 'stale_signature' | 'verify_unavailable'
  }
}

// One-way, platform-tagged hash of the verified team player id.
export function gcIdentityHash(teamPlayerId) {
  return sha256Hex(`gc-team:${teamPlayerId}`);
}

export function isAppleKeyUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    !url.username && !url.password && !url.port &&
    url.hostname.endsWith('.apple.com') &&
    url.pathname.endsWith('.cer') &&
    String(value).length <= 300
  );
}

export function base64ToBytes(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  if (!text || text.length > 4096 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

// ---- minimal DER reader: pulls the SubjectPublicKeyInfo out of an X.509 certificate ----

function readTlv(bytes, pos) {
  if (pos + 2 > bytes.length) throw new Error('der');
  const tag = bytes[pos];
  let len = bytes[pos + 1];
  let valueStart = pos + 2;
  if (len & 0x80) {
    const count = len & 0x7f;
    if (count < 1 || count > 3 || valueStart + count > bytes.length) throw new Error('der');
    len = 0;
    for (let i = 0; i < count; i++) len = len * 256 + bytes[valueStart++];
  }
  const end = valueStart + len;
  if (end > bytes.length) throw new Error('der');
  return { tag, start: pos, valueStart, end };
}

export function spkiFromCertificate(der) {
  return parseCertificate(der).spki;
}

const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// The RSA signature algorithms a certificate in the chain may use, by OID (hex of the DER value).
const SIGNATURE_HASHES = {
  '2a864886f70d01010b': 'SHA-256', // sha256WithRSAEncryption
  '2a864886f70d01010c': 'SHA-384', // sha384WithRSAEncryption
  '2a864886f70d01010d': 'SHA-512', // sha512WithRSAEncryption
};
const OID_ORGANIZATION = '55040a'; // 2.5.4.10

function readTime(bytes, tlv) {
  const s = new TextDecoder().decode(bytes.slice(tlv.valueStart, tlv.end));
  const m = tlv.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s) : tlv.tag === 0x18 ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s) : null;
  if (!m) throw new Error('der');
  let year = Number(m[1]);
  if (tlv.tag === 0x17) year += year < 50 ? 2000 : 1900;
  return Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

// The organization (O) in an X.509 Name, or '' when it has none.
function organizationOf(bytes, name) {
  for (let set = name.valueStart; set < name.end; set = readTlv(bytes, set).end) {
    const setTlv = readTlv(bytes, set);
    for (let atv = setTlv.valueStart; atv < setTlv.end; atv = readTlv(bytes, atv).end) {
      const seq = readTlv(bytes, atv);
      const oid = readTlv(bytes, seq.valueStart);
      if (oid.tag === 0x06 && toHex(bytes.slice(oid.valueStart, oid.end)) === OID_ORGANIZATION) {
        const value = readTlv(bytes, oid.end);
        return new TextDecoder().decode(bytes.slice(value.valueStart, value.end));
      }
    }
  }
  return '';
}

/** Splits an X.509 certificate into the parts the chain check needs. Throws on anything malformed. */
export function parseCertificate(der) {
  const bytes = new Uint8Array(der);
  const cert = readTlv(bytes, 0);
  if (cert.tag !== 0x30 || cert.end !== bytes.length) throw new Error('der');
  const tbs = readTlv(bytes, cert.valueStart);
  if (tbs.tag !== 0x30) throw new Error('der');
  let pos = tbs.valueStart;
  let child = readTlv(bytes, pos);
  if (child.tag === 0xa0) { pos = child.end; child = readTlv(bytes, pos); } // optional [0] version
  const serial = child; // serial number
  const innerAlg = readTlv(bytes, serial.end);
  const issuer = readTlv(bytes, innerAlg.end);
  const validity = readTlv(bytes, issuer.end);
  const subject = readTlv(bytes, validity.end);
  const spki = readTlv(bytes, subject.end);
  if (issuer.tag !== 0x30 || validity.tag !== 0x30 || subject.tag !== 0x30 || spki.tag !== 0x30) throw new Error('der');
  const notBeforeTlv = readTlv(bytes, validity.valueStart);
  const notAfterTlv = readTlv(bytes, notBeforeTlv.end);
  const outerAlg = readTlv(bytes, tbs.end);
  const algOid = readTlv(bytes, outerAlg.valueStart);
  const sigBits = readTlv(bytes, outerAlg.end);
  if (outerAlg.tag !== 0x30 || algOid.tag !== 0x06 || sigBits.tag !== 0x03 || bytes[sigBits.valueStart] !== 0) throw new Error('der');
  return {
    tbs: bytes.slice(tbs.start, tbs.end),
    signatureHash: SIGNATURE_HASHES[toHex(bytes.slice(algOid.valueStart, algOid.end))] || null,
    signature: bytes.slice(sigBits.valueStart + 1, sigBits.end),
    issuer: bytes.slice(issuer.start, issuer.end),
    subject: bytes.slice(subject.start, subject.end),
    organization: organizationOf(bytes, subject),
    notBefore: readTime(bytes, notBeforeTlv),
    notAfter: readTime(bytes, notAfterTlv),
    spki: bytes.slice(spki.start, spki.end),
  };
}

async function signedBy(cert, issuerSpki) {
  if (!cert.signatureHash) return false;
  try {
    const key = await crypto.subtle.importKey('spki', issuerSpki, { name: 'RSASSA-PKCS1-v1_5', hash: cert.signatureHash }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, cert.signature, cert.tbs);
  } catch {
    return false;
  }
}

const inDates = (cert, now) => cert.notBefore <= now && now <= cert.notAfter;

/**
 * Checks that a downloaded Game Center key certificate was issued to Apple under Apple's chain, and is in date.
 * Resolves to { spki, notAfter } of the key; throws GameCenterError('bad_signature') for any certificate that fails.
 * `trust` is { intermediates: DER[], rootSpki, organization }, Apple's by default (appleTrust.js).
 */
export async function verifyCertificateChain(der, { now = Date.now(), trust = APPLE_GC_TRUST } = {}) {
  let leaf;
  try {
    leaf = parseCertificate(der);
  } catch {
    throw new GameCenterError('bad_signature');
  }
  if (leaf.organization !== trust.organization || !inDates(leaf, now)) throw new GameCenterError('bad_signature');
  for (const caDer of trust.intermediates) {
    const ca = parseCertificate(caDer);
    if (!sameBytes(ca.subject, leaf.issuer) || !inDates(ca, now)) continue;
    if ((await signedBy(leaf, ca.spki)) && (await signedBy(ca, trust.rootSpki))) return { spki: leaf.spki, notAfter: leaf.notAfter };
  }
  throw new GameCenterError('bad_signature');
}

async function defaultFetchCert(url) {
  const res = await fetch(url, { cf: { cacheTtl: 86400, cacheEverything: true } });
  if (!res.ok) throw new Error('fetch');
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > MAX_CERT_BYTES) throw new Error('size');
  return buffer;
}

async function publicKeySpki(url, fetchCert, now, trust) {
  const cached = certCache.get(url);
  if (cached && cached.trust === trust && now <= cached.notAfter) return cached.spki;
  let der;
  try {
    der = await fetchCert(url);
  } catch {
    throw new GameCenterError('verify_unavailable');
  }
  const { spki, notAfter } = await verifyCertificateChain(der, { now, trust });
  if (certCache.size > 16) certCache.clear();
  certCache.set(url, { spki, notAfter, trust });
  return spki;
}

// When a signature with this timestamp stops being accepted (the timestamp in ms plus the window).
export function claimExpiresAt(timestamp) {
  const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
  return ms + SIGNATURE_MAX_AGE_MS;
}

/**
 * Remembers an accepted signature until its window is over. Resolves to true the first time, false when the same
 * (account, salt, timestamp) was already accepted: the payload is a replay. Only a one-way hash of the three is
 * stored. Salts are compared as bytes, so another spelling of the same base64 is the same salt.
 */
export async function rememberClaim(env, idHash, salt, timestamp, now = Date.now()) {
  const saltBytes = base64ToBytes(salt) || new Uint8Array();
  const saltHex = [...saltBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const claimHash = await sha256Hex(`gc-claim:${idHash}:${saltHex}:${timestamp}`);
  const expiresAt = Math.max(claimExpiresAt(timestamp), now + 1);
  const done = await env.DB.prepare('insert into gc_claims (claim_hash, expires_at) values (?, ?) on conflict (claim_hash) do nothing')
    .bind(claimHash, expiresAt)
    .run();
  return Boolean(done.meta && done.meta.changes === 1);
}

// Deletes remembered signatures whose window is over (run by the scheduled cleanup).
export async function purgeOldClaims(env, now = Date.now()) {
  await env.DB.prepare('delete from gc_claims where expires_at <= ?').bind(now).run();
}

export function signedPayload(playerId, bundleId, timestamp, salt) {
  const id = encoder.encode(playerId);
  const bundle = encoder.encode(bundleId);
  const out = new Uint8Array(id.length + bundle.length + 8 + salt.length);
  out.set(id, 0);
  out.set(bundle, id.length);
  new DataView(out.buffer).setBigUint64(id.length + bundle.length, BigInt(timestamp), false);
  out.set(salt, id.length + bundle.length + 8);
  return out;
}

// Verifies Apple's identity signature. Resolves to the identity hash, or throws GameCenterError.
//   input: { playerId (teamPlayerID), publicKeyUrl, signature (base64), salt (base64), timestamp }
export async function verifyGameCenterIdentity(input, { now = Date.now(), bundleId = GC_BUNDLE_ID, fetchCert = defaultFetchCert, trust = APPLE_GC_TRUST } = {}) {
  const { playerId, publicKeyUrl, signature, salt, timestamp } = input || {};
  const sig = base64ToBytes(signature);
  const saltBytes = base64ToBytes(salt);
  if (
    typeof playerId !== 'string' || !playerId || playerId.length > 128 ||
    !isAppleKeyUrl(publicKeyUrl) || !sig || !saltBytes ||
    !Number.isSafeInteger(timestamp) || timestamp <= 0
  ) throw new GameCenterError('bad_identity');

  // Apple's timestamp is in milliseconds; tolerate seconds from a differently built client.
  const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
  if (Math.abs(now - ms) > SIGNATURE_MAX_AGE_MS) throw new GameCenterError('stale_signature');

  const spki = await publicKeySpki(publicKeyUrl, fetchCert, now, trust);
  const data = signedPayload(playerId, bundleId, timestamp, saltBytes);
  // Apple's published certificates use RSA; older ones signed with SHA-1, newer with SHA-256.
  for (const hash of ['SHA-256', 'SHA-1']) {
    let key;
    try {
      key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
    } catch {
      throw new GameCenterError('verify_unavailable');
    }
    if (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, data)) return gcIdentityHash(playerId);
  }
  throw new GameCenterError('bad_signature');
}
