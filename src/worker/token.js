// HMAC-SHA256 daily start tokens.
//
//   v1.<deviceId>.<date>.<startedAt>.<sig>
//   sig = base64url(HMAC-SHA256(TOKEN_SECRET, "v1.<deviceId>.<date>.<startedAt>"))
//
// The secret lives in `env.TOKEN_SECRET` (.dev.vars locally, `wrangler secret put`
// in production) and is never committed.

const encoder = new TextEncoder();

function base64UrlEncode(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function importKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

// base64url(HMAC-SHA256(secret, payload)). Also used by the live socket ticket (live.js).
export async function signPayload(secret, payload) {
  const key = await importKey(secret);
  return base64UrlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload))));
}

// True when `signature` is the signature of `payload`. The two texts are compared in constant
// time; comparing text (not decoded bytes) also means one signature has exactly one spelling.
export async function payloadSigned(secret, payload, signature) {
  const expected = await signPayload(secret, payload);
  const provided = String(signature == null ? '' : signature);
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

export function randomBase64Url(byteCount) {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(byteCount)));
}

export async function signToken(secret, deviceId, date, startedAt) {
  const payload = `v1.${deviceId}.${date}.${startedAt}`;
  return `${payload}.${await signPayload(secret, payload)}`;
}

// Returns `{ deviceId, date, startedAt }` for a valid token, else `null`.
export async function verifyToken(secret, token) {
  const parts = String(token == null ? '' : token).split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [version, deviceId, date, startedAtRaw, signature] = parts;
  if (!(await payloadSigned(secret, `${version}.${deviceId}.${date}.${startedAtRaw}`, signature))) return null;
  const startedAt = Number(startedAtRaw);
  if (!Number.isFinite(startedAt)) return null;
  return { deviceId, date, startedAt };
}
