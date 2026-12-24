// Anonymous device identity.
//
// The client calls POST /device once; the server returns `deviceId` (uuid v4) and
// `deviceKey` (32 random bytes, base64url) and stores ONLY `sha256(deviceKey)`.
// Every authenticated call sends `Authorization: Device <id>.<key>`.
//
// A device is only a HANDLE. The shared identity — nickname, streak, friend code,
// ban flag — lives on a `players` row, so several devices can be linked to one
// player (link.js). `requireDevice` therefore returns the device row joined with
// its player's identity fields: `id` is the device, `player_id` is the identity.

import { jsonError } from './util.js';
import { allow } from './ratelimit.js';
import { publicAllow } from './public-limits.js';

const encoder = new TextEncoder();
const TOUCH_INTERVAL_MS = 60_000;

const DEVICE_SELECT =
  `select d.id, d.key_hash, d.player_id, d.platform, d.created_at, d.last_seen_at,
          p.nickname, p.streak, p.best_streak, p.last_daily, p.banned
   from devices d
   join players p on p.id = d.player_id
   where d.id = ?`;

function bytesToBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomDeviceKey() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function newDeviceId() {
  return crypto.randomUUID();
}

// Length-checked, constant-time-ish string compare (used on equal-length hex hashes).
export function timingSafeEqual(a, b) {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export function parseAuthHeader(request) {
  const header = (request.headers.get('Authorization') || '').trim();
  const match = /^Device\s+([^.]+)\.(.+)$/.exec(header);
  if (!match) return null;
  return { deviceId: match[1], deviceKey: match[2] };
}

// Look up a device by id + key (constant-time hash compare). Returns the row or null.
export async function verifyDeviceCredentials(env, deviceId, deviceKey) {
  // Credentials can come from a JSON body (a WebSocket hello): anything but two short strings is not a device.
  if (typeof deviceId !== 'string' || typeof deviceKey !== 'string' || !deviceId || !deviceKey) return null;
  if (deviceId.length > 64 || deviceKey.length > 256) return null;
  const row = await env.DB.prepare(DEVICE_SELECT).bind(deviceId).first();
  if (!row) return null;
  const providedHash = await sha256Hex(deviceKey);
  if (!timingSafeEqual(providedHash, row.key_hash)) return null;
  return row;
}

// True while the device exists, still belongs to this player, and the player is not banned.
// The live socket asks this when it opens and on every renewal (FRIENDS_PROTOCOL.md section 6).
export async function deviceBelongs(env, deviceId, playerId) {
  const row = await env.DB.prepare(
    'select 1 as x from devices d join players p on p.id = d.player_id where d.id = ? and d.player_id = ? and p.banned = 0'
  ).bind(deviceId, playerId).first();
  return Boolean(row);
}

// Creates a fresh identity: a `players` row plus its first `devices` handle.
// The two inserts are one batch so a device can never exist without a player.
export async function createDevice(env, nickname, now = Date.now(), platform = null) {
  const playerId = newDeviceId();
  const deviceId = newDeviceId();
  const deviceKey = randomDeviceKey();
  const keyHash = await sha256Hex(deviceKey);
  await env.DB.batch([
    env.DB.prepare(
      'insert into players (id, nickname, created_at, streak, best_streak, banned) values (?, ?, ?, 0, 0, 0)'
    ).bind(playerId, nickname, now),
    env.DB.prepare(
      'insert into devices (id, key_hash, player_id, platform, created_at, last_seen_at) values (?, ?, ?, ?, ?, ?)'
    ).bind(deviceId, keyHash, playerId, platform || null, now, now),
  ]);
  return { deviceId, deviceKey, nickname, playerId };
}

// Resolve the caller from the Authorization header.
// Returns `{ device }` on success, or `{ response }` (a 401 JSON response) on failure.
export async function requireDevice(request, env, now = Date.now()) {
  const creds = parseAuthHeader(request);
  if (!creds) return { response: jsonError('bad_auth', 401, request) };
  const row = await verifyDeviceCredentials(env, creds.deviceId, creds.deviceKey);
  if (!row) {
    // Counted AFTER the lookup, on purpose: a valid credential is never refused, so the lookup cannot be skipped. Past the
    // allowance a wrong credential is answered 429 instead of 401 (an app can tell a flood from one stale credential).
    if (!(await publicAllow(env, 'bad-auth', request))) return { response: jsonError('rate_limited', 429, request) };
    return { response: jsonError('bad_auth', 401, request) };
  }
  if (!(await allow(env.RL_DEVICE, row.id))) return { response: jsonError('rate_limited', 429, request) };
  if (now - (row.last_seen_at || 0) > TOUCH_INTERVAL_MS) {
    await env.DB.prepare('update devices set last_seen_at = ? where id = ?').bind(now, row.id).run();
  }
  return { device: row };
}
