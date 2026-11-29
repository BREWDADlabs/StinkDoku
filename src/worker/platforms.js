// Optional Game Center / Play Games friend matching.
//
// The client sends only hashes, so a raw platform identifier never reaches the server.
// A friend hash matches only an identity the server verified itself: on iOS the Game
// Center account a player claimed with Apple's signature (identity.js), stored in
// `platform_identities` as gcIdentityHash(team player id); the client hashes its Game
// Center friends' team player ids the same way. The `selfHash` a client sends is never
// verified, so it is stored (device_platforms) but nobody is matched on it. Play Games
// gives the server no identity to verify, so an Android sync matches nobody.
//
// Entirely optional: with no sign-in these tables stay empty and friendships are
// built purely from friend codes. A platform match is a friend request, like an add by
// code (friends.js): the other player accepts or declines it, a decline is remembered,
// and the same caps hold.

import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { allow } from './ratelimit.js';
import { DECLINE_MEMORY_MS, MAX_FRIENDS, MAX_INCOMING_REQUESTS, friendCount } from './friends.js';

export const PLATFORMS = ['ios', 'android'];
export const MAX_FRIEND_HASHES = 200;
const HASH_RE = /^[0-9a-f]{64}$/;
const CHUNK = 50;
// 200 hashes of 64 hex characters are about 13.5 KB of JSON, more than readJson()'s
// default 8 KB, so this route has its own limit (otherwise a player with more than about
// 120 platform friends could not sync them).
const PLATFORM_BODY_LIMIT = 32 * 1024;

export function isPlatform(value) {
  return PLATFORMS.includes(value);
}

export function isValidHash(value) {
  return typeof value === 'string' && HASH_RE.test(value.toLowerCase());
}

// De-duplicates, drops anything malformed and caps the list.
export function normalizeHashes(list) {
  const out = [];
  const seen = new Set();
  for (const value of Array.isArray(list) ? list : []) {
    if (!isValidHash(value)) continue;
    const hash = value.toLowerCase();
    if (seen.has(hash)) continue;
    seen.add(hash);
    out.push(hash);
    if (out.length >= MAX_FRIEND_HASHES) break;
  }
  return out;
}

function chunks(list, size = CHUNK) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Records/refreshes my platform hash, then sends a friend request to every verified player
// in my platform friend list who is not a friend yet. Nobody is befriended here, however
// often both sides sync: a player who already asked me, whom I already asked, who declined
// me inside the window, or who holds MAX_INCOMING_REQUESTS open requests gets no new
// request. Returns `{ linked: 0, requested }` or `{ error }` (`linked` stays for apps that
// read it; it is always 0 now).
export async function syncPlatform(env, device, body, now = Date.now()) {
  const { platform, selfHash, friendHashes } = body || {};
  if (!isPlatform(platform)) return { error: 'bad_platform' };
  if (!isValidHash(selfHash)) return { error: 'bad_hash' };

  const hashes = normalizeHashes(friendHashes);
  await env.DB.prepare(
    `insert into device_platforms (device_id, platform, platform_id_hash, updated_at)
     values (?, ?, ?, ?)
     on conflict (device_id, platform) do update set
       platform_id_hash = excluded.platform_id_hash,
       updated_at = excluded.updated_at`
  )
    .bind(device.id, platform, selfHash.toLowerCase(), now)
    .run();

  // Play Games has no identity the server verified, so it matches nobody.
  if (platform !== 'ios') return { linked: 0, requested: 0 };

  // Which of my platform friends already play StinkDoku? Match only verified Game Center
  // identities; each belongs to exactly one PLAYER (friends are player-to-player).
  const matches = new Set();
  for (const chunk of chunks(hashes)) {
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await env.DB.prepare(
      `select i.player_id as playerId
       from platform_identities i
       join players pl on pl.id = i.player_id
       where i.platform = 'ios' and i.id_hash in (${placeholders}) and i.player_id != ? and pl.banned = 0`
    )
      .bind(...chunk, device.player_id)
      .all();
    for (const row of results || []) matches.add(row.playerId);
  }
  if (!matches.size) return { linked: 0, requested: 0 };

  // Skip friends, players with a request either way and players who declined me inside the
  // window, and stay inside my friend cap.
  const mine = await env.DB.prepare(
    `select friend_id as id from friends where player_id = ?1
     union select to_id from friend_requests where from_id = ?1
     union select from_id from friend_requests where to_id = ?1
     union select to_id from friend_declines where from_id = ?1 and declined_at > ?2`
  )
    .bind(device.player_id, now - DECLINE_MEMORY_MS)
    .all();
  const known = new Set((mine.results || []).map((row) => row.id));
  let room = MAX_FRIENDS - (await friendCount(env, device.player_id));

  // Open requests each matched player already holds (askers who are not banned).
  const open = new Map();
  for (const chunk of chunks([...matches])) {
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await env.DB.prepare(
      `select r.to_id as id, count(*) as c
       from friend_requests r join players p on p.id = r.from_id
       where r.to_id in (${placeholders}) and p.banned = 0
       group by r.to_id`
    )
      .bind(...chunk)
      .all();
    for (const row of results || []) open.set(row.id, row.c);
  }

  const statements = [];
  for (const id of matches) {
    if (room <= 0) break;
    if (known.has(id)) continue;
    if ((open.get(id) || 0) >= MAX_INCOMING_REQUESTS) continue;
    room -= 1;
    statements.push(
      env.DB.prepare(
        "insert into friend_requests (from_id, to_id, source, created_at) values (?, ?, 'platform', ?) on conflict do nothing"
      ).bind(device.player_id, id, now)
    );
  }
  if (statements.length) await env.DB.batch(statements);
  return { linked: 0, requested: statements.length };
}

// POST /api/v1/friends/platform
export async function syncPlatformRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (auth.device.banned) return jsonError('banned', 403, request);
  if (!(await allow(env.RL_FRIENDS, auth.device.id))) return jsonError('rate_limited', 429, request);

  const parsed = await readJson(request, PLATFORM_BODY_LIMIT);
  if (parsed.error) return parsed.error;

  const result = await syncPlatform(env, auth.device, parsed.body, now);
  if (result.error) return jsonError(result.error, 400, request);
  return json({ linked: result.linked, requested: result.requested }, 200, request);
}
