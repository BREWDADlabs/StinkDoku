// Cross-device "link a device".
//
// A player can run the same identity on an iPhone, an Android phone and the web
// without an account. One device shows a short one-time code; another device
// redeems it and the two players are MERGED so nothing is lost — same nickname,
// friends, friend code, streaks, head-to-head record and leaderboard rows.
// The shared id is a random player id. It is not an advertising tracker.

import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { allow } from './ratelimit.js';
import { ROOM_ALPHABET } from './rooms.js';
import { randomCode } from './codes.js';
import { MAX_FRIENDS } from './friends.js';
import { mergeProgress } from '../shared/progress.js';
import { tellHub } from './notify.js';
import { linkedMarks } from './progressMarks.js';
import { adjustedMs } from '../shared/scoring.js';
import { guardStored } from './progress-guard.js';
import { copyGuard, isStaleCopy, nextStamp } from './progress-cas.js';

export const LINK_CODE_LENGTH = 8;
export const LINK_CODE_TTL_MS = 10 * 60 * 1000;
export const LINK_CODE_RE = new RegExp(`^[${ROOM_ALPHABET}]{${LINK_CODE_LENGTH}}$`);
const UUID_RE = /^[0-9a-f-]{36}$/i;

// Consumed codes cannot be reused, and expired codes cannot be redeemed.
// Drop both so a used or expired pairing code is not kept after it is dead.
// A still-valid unused code is left for its owner.
export async function purgeStaleLinkCodes(env, now) {
  await env.DB.prepare(
    'delete from link_codes where consumed_at is not null or expires_at <= ?'
  ).bind(now).run();
}

async function deleteLinkCode(env, code) {
  await env.DB.prepare('delete from link_codes where code = ?').bind(code).run();
}

export function randomLinkCode() {
  return randomCode(ROOM_ALPHABET, LINK_CODE_LENGTH);
}

// Same forgiving normalization as friend codes: uppercase, keep only alphabet
// characters, so "abcd-efgh" or "ABCD EFGH" still works.
export function normalizeLinkCode(input) {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => ROOM_ALPHABET.includes(char))
    .join('')
    .slice(0, LINK_CODE_LENGTH);
}

// A stored blob as the merge reads it: prototype-named ids dropped and far-future stamps clamped (progress-guard.js).
function parseProgress(raw, now, rowUpdatedAt) {
  if (!raw) return null;
  try {
    return guardStored(JSON.parse(raw), now, rowUpdatedAt);
  } catch {
    return null;
  }
}

// A daily result is better in the leaderboard's own order: unflagged before flagged, then the lower ranked
// (adjusted) time, then elapsed, mistakes, hints and the earlier submission. Keeps the right row when two
// players share a date.
export function isBetterResult(a, b) {
  if (Boolean(a.flagged) !== Boolean(b.flagged)) return !a.flagged;
  const adjusted = adjustedMs(a.elapsed_ms, a.hints, a.mistakes) - adjustedMs(b.elapsed_ms, b.hints, b.mistakes);
  if (adjusted !== 0) return adjusted < 0;
  if (a.elapsed_ms !== b.elapsed_ms) return a.elapsed_ms < b.elapsed_ms;
  if ((a.mistakes || 0) !== (b.mistakes || 0)) return (a.mistakes || 0) < (b.mistakes || 0);
  if ((a.hints || 0) !== (b.hints || 0)) return (a.hints || 0) < (b.hints || 0);
  return a.submitted_at < b.submitted_at;
}

const DAY_MS = 86_400_000;

function dayNumber(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / DAY_MS) : null;
}

// Streak continuity follows the most recent daily. Each side proves a run of played days (last_daily back
// `streak` days). When the older run reaches the day before the newer run starts, or overlaps it, both devices
// played every day of the union, so the streak is the union's length (max(newer, older + gap)). Otherwise a day
// is missing and the newer streak is kept as is. A streak is never lowered and never invented; equal dates
// take the larger one.
export function pickStreak(a, b) {
  const sa = Math.max(0, Math.trunc(Number(a.streak) || 0));
  const sb = Math.max(0, Math.trunc(Number(b.streak) || 0));
  const da = sa ? dayNumber(a.last_daily) : null;
  const db = sb ? dayNumber(b.last_daily) : null;
  const pick = (s, side) => ({ streak: s, last_daily: side.last_daily || null });
  if (da === null && db === null) return pick(Math.max(sa, sb), (a.last_daily || '') >= (b.last_daily || '') ? a : b);
  if (db === null) return pick(sa, a);
  if (da === null) return pick(sb, b);
  const [newer, sn, so, dn, dold] = da >= db ? [a, sa, sb, da, db] : [b, sb, sa, db, da];
  const gap = dn - dold;
  if (gap === 0) return pick(Math.max(sn, so), newer);
  if (gap > sn) return pick(sn, newer);
  return pick(Math.max(sn, so + gap), newer);
}

// The target (the player that owns the code) keeps its nickname and friend code.
export function mergePlayerFields(target, join, now = Date.now()) {
  const streak = pickStreak(target, join);
  const targetBlob = parseProgress(target.progress, now, target.progress_updated_at);
  const joinBlob = parseProgress(join.progress, now, join.progress_updated_at);
  const progress = mergeProgress(targetBlob, joinBlob);
  const linked = linkedMarks(targetBlob, joinBlob);
  if (linked.length > 1) progress._linked = linked;
  // The devices' sync counters (progress.js): without them a retry of an earlier request after the link would be counted twice.
  const sync = { ...((joinBlob && joinBlob._sync) || {}), ...((targetBlob && targetBlob._sync) || {}) };
  if (Object.keys(sync).length) progress._sync = Object.fromEntries(Object.entries(sync).slice(-24));
  return {
    nickname: target.nickname,
    streak: streak.streak,
    best_streak: Math.max(target.best_streak || 0, join.best_streak || 0, streak.streak),
    last_daily: streak.last_daily,
    friend_code: target.friend_code || join.friend_code || null,
    banned: target.banned || join.banned ? 1 : 0,
    created_at: Math.min(target.created_at, join.created_at),
    progress: JSON.stringify(progress),
    // Strictly later than both copies, so a writer that read either of them finds the row changed.
    progress_updated_at: nextStamp(now, target.progress_updated_at, join.progress_updated_at),
  };
}

// Folds the joining player into the target: moves its devices, unions friends,
// merges daily results (best per date) and re-points head-to-head rows. The joining
// player is deleted afterwards. Safe to call once (the caller claims the code first).
// A progress save of either player that lands while the merge is being prepared makes the batch fail (the guards below);
// the merge is then prepared again from the new rows, up to three times.
export async function mergePlayers(env, targetId, joinId, now = Date.now()) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await mergeOnce(env, targetId, joinId, now);
    } catch (error) {
      if (!isStaleCopy(error) || attempt >= 2) throw error;
    }
  }
}

async function mergeOnce(env, targetId, joinId, now) {
  if (!targetId || !joinId || targetId === joinId) return;
  const read = (id) => env.DB.prepare('select *, length(progress) as plen from players where id = ?').bind(id).first();
  const target = await read(targetId);
  const join = await read(joinId);
  if (!target || !join) return;

  // First in the batch: it fails, and rolls everything back, if either progress copy changed since it was read.
  const statements = [copyGuard(env, targetId, target), copyGuard(env, joinId, join)];

  // 1. Every device of the joining player moves onto the target identity.
  statements.push(env.DB.prepare('update devices set player_id = ? where player_id = ?').bind(targetId, joinId));

  // 2. Daily starts: the first start for a date wins (on conflict keeps the target's).
  statements.push(env.DB.prepare(
    'insert into daily_starts (player_id, date, started_at) select ?, date, started_at from daily_starts where player_id = ? on conflict (player_id, date) do nothing'
  ).bind(targetId, joinId));
  statements.push(env.DB.prepare('delete from daily_starts where player_id = ?').bind(joinId));

  // 3. Head-to-head rows and pending invites now belong to the target.
  statements.push(env.DB.prepare('update h2h_matches set p1 = ? where p1 = ?').bind(targetId, joinId));
  statements.push(env.DB.prepare('update h2h_matches set p2 = ? where p2 = ?').bind(targetId, joinId));
  statements.push(env.DB.prepare('update h2h_matches set winner = ? where winner = ?').bind(targetId, joinId));
  // "or ignore": only one open invite may exist per pair and direction (migration 0009). An invite that would
  // collide with one the target already has stays with the joining player and is removed with it below.
  statements.push(env.DB.prepare('update or ignore h2h_invites set from_id = ? where from_id = ?').bind(targetId, joinId));
  statements.push(env.DB.prepare('update or ignore h2h_invites set to_id = ? where to_id = ?').bind(targetId, joinId));
  // A retry is recognised by who resolved the invite, so that follows the player too.
  statements.push(env.DB.prepare('update h2h_invites set resolved_by = ? where resolved_by = ?').bind(targetId, joinId));
  statements.push(env.DB.prepare('delete from h2h_invites where from_id = to_id'));

  // 3b. Live match rooms follow the player too. Otherwise the rows would be deleted with the joining player while the
  // room kept its old id: the match would be recorded under an id that no longer exists (it would never count, and a
  // later "Delete my data" could not find the room). The rooms themselves are told after the batch (rekeyPlayer below).
  const liveRooms = ((await env.DB.prepare('select room_code from active_rooms where player_id = ?')
    .bind(joinId).all()).results || []).map((row) => row.room_code);
  statements.push(env.DB.prepare('update or ignore active_rooms set player_id = ? where player_id = ?').bind(targetId, joinId));

  // 4. Daily results: keep the best row per date.
  const joinResults = (await env.DB.prepare(
    'select date, elapsed_ms, client_ms, hints, mistakes, submitted_at, flagged from daily_results where player_id = ?'
  ).bind(joinId).all()).results || [];
  const targetResults = new Map(((await env.DB.prepare(
    'select date, elapsed_ms, hints, mistakes, submitted_at, flagged from daily_results where player_id = ?'
  ).bind(targetId).all()).results || []).map((row) => [row.date, row]));
  for (const row of joinResults) {
    const mine = targetResults.get(row.date);
    if (!mine) {
      statements.push(env.DB.prepare(
        'insert into daily_results (player_id, date, elapsed_ms, client_ms, hints, mistakes, submitted_at, flagged) values (?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(targetId, row.date, row.elapsed_ms, row.client_ms, row.hints, row.mistakes, row.submitted_at, row.flagged));
    } else if (isBetterResult(row, mine)) {
      statements.push(env.DB.prepare(
        'update daily_results set elapsed_ms = ?, client_ms = ?, hints = ?, mistakes = ?, submitted_at = ?, flagged = ? where player_id = ? and date = ?'
      ).bind(row.elapsed_ms, row.client_ms, row.hints, row.mistakes, row.submitted_at, row.flagged, targetId, row.date));
    }
  }
  statements.push(env.DB.prepare('delete from daily_results where player_id = ?').bind(joinId));

  // 5. Friends: union both sides' peers (cap-aware), re-pointing the other players'
  // edges from the joining player to the target so nobody is left pointing at a ghost.
  const edges = (await env.DB.prepare(
    'select player_id, friend_id from friends where player_id = ? or friend_id = ?'
  ).bind(joinId, joinId).all()).results || [];
  const peers = new Set();
  for (const edge of edges) {
    if (edge.player_id !== joinId && edge.player_id !== targetId) peers.add(edge.player_id);
    if (edge.friend_id !== joinId && edge.friend_id !== targetId) peers.add(edge.friend_id);
  }
  const targetFriends = new Set(((await env.DB.prepare('select friend_id from friends where player_id = ?')
    .bind(targetId).all()).results || []).map((row) => row.friend_id));
  for (const id of targetFriends) peers.add(id);
  statements.push(env.DB.prepare('delete from friends where player_id = ? or friend_id = ?').bind(joinId, joinId));
  let room = MAX_FRIENDS - targetFriends.size;
  for (const peer of peers) {
    if (peer === targetId || peer === joinId || targetFriends.has(peer)) continue;
    if (room <= 0) break;
    room -= 1;
    statements.push(env.DB.prepare(
      "insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', ?) on conflict do nothing"
    ).bind(targetId, peer, now));
    statements.push(env.DB.prepare(
      "insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', ?) on conflict do nothing"
    ).bind(peer, targetId, now));
  }

  // 5b. Open friend requests follow the joining player to the target. Requests between the two, and with
  // players the target is now friends with, are dropped (the statements run in order, after the friends above).
  statements.push(
    env.DB.prepare(
      'insert into friend_requests (from_id, to_id, source, created_at) select ?, to_id, source, created_at from friend_requests where from_id = ? and to_id != ? on conflict do nothing'
    ).bind(targetId, joinId, targetId),
    env.DB.prepare(
      'insert into friend_requests (from_id, to_id, source, created_at) select from_id, ?, source, created_at from friend_requests where to_id = ? and from_id != ? on conflict do nothing'
    ).bind(targetId, joinId, targetId),
    env.DB.prepare('delete from friend_requests where from_id = ? or to_id = ?').bind(joinId, joinId),
    env.DB.prepare(
      `delete from friend_requests
        where (from_id = ?1 and to_id in (select friend_id from friends where player_id = ?1))
           or (to_id = ?1 and from_id in (select friend_id from friends where player_id = ?1))`
    ).bind(targetId),
    // Remembered declines follow too, both the ones the joining player made and the ones made against it.
    env.DB.prepare(
      `insert into friend_declines (from_id, to_id, declined_at) select from_id, ?, declined_at from friend_declines where to_id = ? and from_id != ?
       on conflict (from_id, to_id) do update set declined_at = max(declined_at, excluded.declined_at)`
    ).bind(targetId, joinId, targetId),
    env.DB.prepare(
      `insert into friend_declines (from_id, to_id, declined_at) select ?, to_id, declined_at from friend_declines where from_id = ? and to_id != ?
       on conflict (from_id, to_id) do update set declined_at = max(declined_at, excluded.declined_at)`
    ).bind(targetId, joinId, targetId),
    env.DB.prepare('delete from friend_declines where from_id = ? or to_id = ?').bind(joinId, joinId),
  );

  // 6. Merge the identity fields (nickname/friend code stay the target's).
  const merged = mergePlayerFields(target, join, now);
  statements.push(env.DB.prepare(
    'update players set nickname = ?, streak = ?, best_streak = ?, last_daily = ?, friend_code = ?, banned = ?, created_at = ?, progress = ?, progress_updated_at = ? where id = ?'
  ).bind(merged.nickname, merged.streak, merged.best_streak, merged.last_daily, merged.friend_code,
    merged.banned, merged.created_at, merged.progress, merged.progress_updated_at, targetId));

  // 6b. Verified platform accounts (Game Center) follow the merge. If both players had one for the
  // same platform the target's stays; the joining player's is dropped (a code link is explicit consent).
  statements.push(env.DB.prepare(
    'delete from platform_identities where player_id = ? and platform in (select platform from platform_identities where player_id = ?)'
  ).bind(joinId, targetId));
  statements.push(env.DB.prepare('update platform_identities set player_id = ? where player_id = ?').bind(targetId, joinId));

  // 7. The joining player is now empty (all devices moved) — remove it.
  statements.push(env.DB.prepare('delete from players where id = ?').bind(joinId));

  await env.DB.batch(statements);

  for (const code of liveRooms) {
    try {
      await env.ROOM.get(env.ROOM.idFromName(code)).rekeyPlayer(joinId, targetId);
    } catch {
      // the room is gone or unreachable: nothing left to re-key
    }
  }
  // Live sockets of the joining player get `reconnect` and close; a new ticket leads to the target's hub.
  await tellHub(env, null, joinId, 'reconnect');
}

// ---- routes -------------------------------------------------------------

// POST /api/v1/link/code — mint a one-time code for the caller's player.
export async function createLinkCodeRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const device = auth.device;
  if (device.banned) return jsonError('banned', 403, request);
  if (!(await allow(env.RL_LINK_CODE, device.id))) return jsonError('rate_limited', 429, request);

  // Drop consumed and expired codes (this player and any other), then retire this
  // player's still-valid unused code so only the new one works.
  await purgeStaleLinkCodes(env, now);
  await env.DB.prepare('delete from link_codes where player_id = ? and consumed_at is null')
    .bind(device.player_id).run();

  const expiresAt = now + LINK_CODE_TTL_MS;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomLinkCode();
    try {
      await env.DB.prepare(
        'insert into link_codes (code, player_id, created_by, created_at, expires_at) values (?, ?, ?, ?, ?)'
      ).bind(code, device.player_id, device.id, now, expiresAt).run();
      return json({ code, expiresAt }, 200, request);
    } catch {
      continue; // code collision — roll again
    }
  }
  return jsonError('server_error', 500, request);
}

// POST /api/v1/link/join { code } — redeem a code and merge into that player.
export async function joinLinkCodeRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const device = auth.device;
  if (device.banned) return jsonError('banned', 403, request);
  if (!(await allow(env.RL_LINK_JOIN, device.id))) return jsonError('rate_limited', 429, request);

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const code = normalizeLinkCode(parsed.body ? parsed.body.code : undefined);
  if (!LINK_CODE_RE.test(code)) return jsonError('bad_code', 400, request);

  const row = await env.DB.prepare(
    'select code, player_id, expires_at, consumed_at from link_codes where code = ?'
  ).bind(code).first();
  if (!row) return jsonError('no_code', 404, request);
  if (row.consumed_at) {
    await deleteLinkCode(env, code);
    return jsonError('used', 409, request);
  }
  if (row.expires_at <= now) {
    await deleteLinkCode(env, code);
    return jsonError('expired', 410, request);
  }
  // The owner's own code must stay valid for the other device.
  if (row.player_id === device.player_id) return jsonError('self_code', 409, request);

  // Single use: claim the code before doing any work, so a racing second redeem loses.
  const claimed = await env.DB.prepare(
    'update link_codes set consumed_at = ? where code = ? and consumed_at is null'
  ).bind(now, code).run();
  if (!claimed.meta || claimed.meta.changes === 0) {
    await deleteLinkCode(env, code);
    return jsonError('used', 409, request);
  }

  await mergePlayers(env, row.player_id, device.player_id, now);
  await deleteLinkCode(env, code);
  const target = await env.DB.prepare('select nickname from players where id = ?').bind(row.player_id).first();
  const count = await env.DB.prepare('select count(*) as c from devices where player_id = ?').bind(row.player_id).first();
  return json({ linked: true, nickname: target ? target.nickname : null, deviceCount: count ? count.c : 0 }, 200, request);
}

// GET /api/v1/link/devices — the caller's linked devices.
export async function linkDevicesRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const device = auth.device;
  const { results } = await env.DB.prepare(
    'select id, platform, created_at, last_seen_at from devices where player_id = ? order by created_at asc'
  ).bind(device.player_id).all();
  const devices = (results || []).map((row) => ({
    id: row.id,
    platform: row.platform || null,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    thisDevice: row.id === device.id,
  }));
  return json({ devices, count: devices.length }, 200, request);
}

// DELETE /api/v1/link/devices/:id — unlink one device from the caller's player.
// The unlinked device keeps its local progress but becomes a fresh identity on its
// next launch. The last remaining device cannot be unlinked ("Delete my data" is for that).
export async function unlinkDeviceRoute(request, env, deviceId, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const device = auth.device;
  const id = String(deviceId == null ? '' : deviceId);
  if (!UUID_RE.test(id)) return jsonError('bad_device', 400, request);

  const target = await env.DB.prepare('select id, player_id from devices where id = ?').bind(id).first();
  if (!target || target.player_id !== device.player_id) return jsonError('no_device', 404, request);

  const count = await env.DB.prepare('select count(*) as c from devices where player_id = ?')
    .bind(device.player_id).first();
  if (!count || count.c <= 1) {
    return jsonError('last_device', 409, request, 'Unlink needs another linked device; use Delete my data instead.');
  }

  await env.DB.prepare('delete from devices where id = ?').bind(id).run();
  await tellHub(env, null, device.player_id, 'dropDevice', id); // its live sockets close with 4001
  return json({ unlinked: true, self: id === device.id }, 200, request);
}
