// A small, real certificate authority for the Game Center tests: a root key, an intermediate certificate signed by
// it, and leaf certificates signed by the intermediate, all real X.509 DER with real RSA signatures. The Worker checks
// the chain exactly as it checks Apple's; the tests pass this chain as `trust` in place of Apple's.

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
export const der = (tag, ...parts) => {
  const body = concat(...parts);
  const n = body.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return concat(Uint8Array.of(tag, ...len), body);
};
const hex = (h) => Uint8Array.from(h.match(/../g).map((b) => parseInt(b, 16)));
const text = (s) => new TextEncoder().encode(s);
const OID = { sha256WithRSA: '2a864886f70d01010b', country: '550406', org: '55040a', cn: '550403' };
const algId = () => der(0x30, der(0x06, hex(OID.sha256WithRSA)), der(0x05));
const name = ({ country = 'US', org, cn }) => der(0x30,
  der(0x31, der(0x30, der(0x06, hex(OID.country)), der(0x13, text(country)))),
  der(0x31, der(0x30, der(0x06, hex(OID.org)), der(0x0c, text(org)))),
  der(0x31, der(0x30, der(0x06, hex(OID.cn)), der(0x0c, text(cn)))));
const utc = (ms) => {
  const d = new Date(ms);
  const p = (v) => String(v).padStart(2, '0');
  return der(0x17, text(`${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`));
};
const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' };
export const newKey = () => crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
export const spkiOf = async (key) => new Uint8Array(await crypto.subtle.exportKey('spki', key.publicKey));

let serial = 1;
/** A certificate for `subjectKey`, signed by `issuerKey`. Dates are ms; `tamper` flips a byte after signing. */
export async function certificate({ issuer, issuerKey, subject, subjectKey, notBefore, notAfter, tamper = false }) {
  serial += 1;
  const tbs = der(0x30,
    der(0xa0, der(0x02, Uint8Array.of(2))), der(0x02, Uint8Array.of(serial & 0x7f)), algId(),
    name(issuer), der(0x30, utc(notBefore), utc(notAfter)), name(subject), await spkiOf(subjectKey));
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', issuerKey.privateKey, tbs));
  if (tamper) tbs[tbs.length - 5] ^= 1;
  return der(0x30, tbs, algId(), der(0x03, Uint8Array.of(0), sig));
}

export const ROOT_NAME = { org: 'Test Root Co', cn: 'Test Root' };
export const CA_NAME = { org: 'Test Root Co', cn: 'Test Code Signing CA' };
export const APPLE_NAME = { org: 'Apple Inc.', cn: 'Apple Inc.' };
const YEAR = 365 * 24 * 3600 * 1000;

/** A root key, and an intermediate CA certificate signed by it. `trust` is what the Worker takes in place of Apple's. */
export async function testAuthority(now = Date.now()) {
  const rootKey = await newKey();
  const caKey = await newKey();
  const caCert = await certificate({ issuer: ROOT_NAME, issuerKey: rootKey, subject: CA_NAME, subjectKey: caKey, notBefore: now - YEAR, notAfter: now + 10 * YEAR });
  return { rootKey, caKey, caCert, trust: { intermediates: [caCert], rootSpki: await spkiOf(rootKey), organization: 'Apple Inc.' } };
}

/** A leaf certificate as Apple's would be: subject Apple Inc., signed by the authority's intermediate. */
export async function leafFor(authority, leafKey, { now = Date.now(), notBefore = now - YEAR / 2, notAfter = now + YEAR / 2, subject = APPLE_NAME, signedBy, tamper } = {}) {
  return certificate({ issuer: CA_NAME, issuerKey: signedBy || authority.caKey, subject, subjectKey: leafKey, notBefore, notAfter, tamper });
}
