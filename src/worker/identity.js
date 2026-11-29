// Game Center auto-sync: recognise a returning player by their verified Game Center
// account and merge their players automatically, with the same merge rules as a link code
// (mergePlayers in link.js), so nothing is lost and nothing is counted twice.
//
// POST /api/v1/link/platform
//   { platform: 'ios', playerId, publicKeyUrl, signature, salt, timestamp }
// → { linked: true, merged, firstLink, nickname, deviceCount }
//
// Safety rules:
//   * Only a signature Apple made is accepted (gamecenter.js); an unverified id never merges.
//   * Each signature is accepted once: a captured payload sent again inside its 10-minute window
//     is refused as stale (gc_claims).
//   * One Game Center account belongs to one player (primary key), and one player holds at
//     most one account per platform (unique index). A device already tied to a different
//     Game Center account is refused instead of being merged into someone else.
//   * The player that already owns the account is the merge target, so a new device joins the
//     existing dragon and keeps its nickname and friend code.

import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { allow } from './ratelimit.js';
import { GC_BUNDLE_ID, GameCenterError, rememberClaim, verifyGameCenterIdentity } from './gamecenter.js';
import { mergePlayers } from './link.js';

const PLATFORM = 'ios';

async function summary(env, playerId) {
  const player = await env.DB.prepare('select nickname from players where id = ?').bind(playerId).first();
  const count = await env.DB.prepare('select count(*) as c from devices where player_id = ?').bind(playerId).first();
  return { nickname: player ? player.nickname : null, deviceCount: count ? count.c : 0 };
}

// Ties the verified identity hash to the caller's player, merging into the existing owner
// when another player already has it. Returns { error } or { merged, firstLink, playerId }.
export async function claimPlatformIdentity(env, device, idHash, now = Date.now()) {
  const mine = device.player_id;
  const own = await env.DB.prepare('select id_hash from platform_identities where player_id = ? and platform = ?')
    .bind(mine, PLATFORM).first();
  if (own && own.id_hash !== idHash) return { error: 'platform_mismatch' };

  const owner = await env.DB.prepare('select player_id from platform_identities where platform = ? and id_hash = ?')
    .bind(PLATFORM, idHash).first();
  if (owner && owner.player_id === mine) return { merged: false, firstLink: false, playerId: mine };

  if (!owner) {
    await env.DB.prepare('insert or ignore into platform_identities (platform, id_hash, player_id, created_at) values (?, ?, ?, ?)')
      .bind(PLATFORM, idHash, mine, now).run();
    const after = await env.DB.prepare('select player_id from platform_identities where platform = ? and id_hash = ?')
      .bind(PLATFORM, idHash).first();
    if (after && after.player_id === mine) return { merged: false, firstLink: true, playerId: mine };
    // Another device claimed the same account at the same moment: fall through and merge into it.
    return mergeInto(env, after && after.player_id, mine, now);
  }
  return mergeInto(env, owner.player_id, mine, now);
}

async function mergeInto(env, targetId, mine, now) {
  if (!targetId) return { error: 'conflict' };
  try {
    await mergePlayers(env, targetId, mine, now);
  } catch {
    return { error: 'conflict' }; // a concurrent merge won; the caller can simply retry
  }
  return { merged: true, firstLink: false, playerId: targetId };
}

// `deps` lets tests supply Apple's certificate without network access.
export async function claimPlatformRoute(request, env, now = nowMs(env), deps = {}) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const device = auth.device;
  if (device.banned) return jsonError('banned', 403, request);
  if (!(await allow(env.RL_LINK_JOIN, device.id))) return jsonError('rate_limited', 429, request);

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};
  if (body.platform !== PLATFORM) return jsonError('bad_platform', 400, request);

  let idHash;
  try {
    idHash = await verifyGameCenterIdentity(body, { now, bundleId: env.GC_BUNDLE_ID || GC_BUNDLE_ID, ...deps });
  } catch (error) {
    if (error instanceof GameCenterError) {
      return jsonError(error.code, error.code === 'verify_unavailable' ? 503 : 400, request);
    }
    throw error;
  }
  // The app asks Game Center for a new signature on every sign-in, so a second use is a replay. It gets the answer an
  // old signature gets, which every app version already explains.
  if (!(await rememberClaim(env, idHash, body.salt, body.timestamp, now))) return jsonError('stale_signature', 400, request);

  const result = await claimPlatformIdentity(env, device, idHash, now);
  if (result.error) return jsonError(result.error, 409, request);
  const info = await summary(env, result.playerId);
  return json({ linked: true, merged: result.merged, firstLink: result.firstLink, ...info }, 200, request);
}
