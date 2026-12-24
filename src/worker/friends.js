// Friends: mutual edges made when a friend request is accepted, plus the streaks +
// head-to-head view used by the Friends screen.
//
// Adding by code (or a platform match, platforms.js) only writes a row in
// `friend_requests`. The other player accepts it (the friendship is written both
// ways) or declines it (the row goes, and the decline is remembered in
// `friend_declines` for DECLINE_MEMORY_MS, so neither route asks again in that time).
// A request gives the asker nothing of the other player; the one asked sees only the
// asker's public name (nickname.js). Nobody holds more than MAX_INCOMING_REQUESTS
// open requests.
//
// Nothing here is required to play: with no friends every endpoint answers with an
// empty list.

import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { allow } from './ratelimit.js';
import { FRIEND_CODE_RE, ensureFriendCode, normalizeFriendCode, rotateFriendCode } from './friendcode.js';
import { visibleStates } from './visibility.js';
import { liveStreak } from './streak.js';
import { publicNickname } from './nickname.js';
import { cancelBetweenStatement } from './invites.js';
import { closeCanceledChallenges } from './challenges.js';

export const MAX_FRIENDS = 100;
const MAX_LIST = 100;
// The most open requests a player can hold. A request past it is not written, and the asker is told
// what it is always told. GET /friends lists the same number (newest first).
export const MAX_INCOMING_REQUESTS = 50;
// How long a decline keeps the same asker from asking again, by code or by platform.
export const DECLINE_MEMORY_MS = 30 * 24 * 60 * 60 * 1000;
const ID_RE = /^[0-9a-f-]{36}$/i;

export function todayUtc(now) {
  return new Date(now).toISOString().slice(0, 10);
}

export async function friendCount(env, playerId) {
  const row = await env.DB.prepare('select count(*) as c from friends where player_id = ?')
    .bind(playerId)
    .first();
  return row ? row.c : 0;
}

// Open requests waiting for this player, from askers who are not banned.
export async function incomingCount(env, playerId) {
  const row = await env.DB.prepare(
    'select count(*) as c from friend_requests r join players p on p.id = r.from_id where r.to_id = ? and p.banned = 0'
  ).bind(playerId).first();
  return row ? row.c : 0;
}

// Declines older than the memory window are ignored by every reader, so the cron removes them.
export async function purgeOldDeclines(env, now = Date.now()) {
  await env.DB.prepare('delete from friend_declines where declined_at <= ?').bind(now - DECLINE_MEMORY_MS).run();
}

// Whether `toId` declined a request from `fromId` inside the window.
export async function declinedRecently(env, fromId, toId, now) {
  const row = await env.DB.prepare('select 1 as x from friend_declines where from_id = ? and to_id = ? and declined_at > ?')
    .bind(fromId, toId, now - DECLINE_MEMORY_MS)
    .first();
  return Boolean(row);
}

// Add by code. Writes a request for the other player to accept, or, when that player
// already asked me, accepts their request: both sides then want the friendship.
// Returns `{ requested: true, friend }`, `{ added: true, friend }` or `{ error }`.
// `me` is the caller's DEVICE; its `player_id` is the identity, and friends are
// edges between players.
export async function addFriendByCode(env, me, code, now = Date.now()) {
  const normalized = normalizeFriendCode(code);
  if (!FRIEND_CODE_RE.test(normalized)) return { error: 'bad_code' };

  const target = await env.DB.prepare('select id, nickname, banned from players where friend_code = ?')
    .bind(normalized)
    .first();
  // A banned player is indistinguishable from an unknown code on purpose.
  if (!target || target.banned) return { error: 'no_code' };
  if (target.id === me.player_id) return { error: 'self_code' };

  const existing = await env.DB.prepare('select 1 as x from friends where player_id = ? and friend_id = ?')
    .bind(me.player_id, target.id)
    .first();
  if (existing) return { error: 'already_friends' };

  if ((await friendCount(env, me.player_id)) >= MAX_FRIENDS) return { error: 'too_many_friends' };
  if ((await friendCount(env, target.id)) >= MAX_FRIENDS) return { error: 'friend_list_full' };

  const asked = await env.DB.prepare('select source from friend_requests where from_id = ? and to_id = ?')
    .bind(target.id, me.player_id)
    .first();
  if (asked) {
    await befriend(env, me.player_id, target.id, asked.source, now);
    return { added: true, friend: { id: target.id, nickname: target.nickname } };
  }
  // The asker learns only the public name; nothing else is shared before the request is answered.
  const requested = { requested: true, friend: { nickname: publicNickname(target.id, target.nickname) } };
  // A recent decline, or a full list of open requests, writes nothing. The answer is the same, so the
  // asker cannot tell either from a request that is waiting.
  if (await declinedRecently(env, me.player_id, target.id, now)) return requested;
  if ((await incomingCount(env, target.id)) >= MAX_INCOMING_REQUESTS) return requested;
  await env.DB.prepare(
    "insert into friend_requests (from_id, to_id, source, created_at) values (?, ?, 'code', ?) on conflict do nothing"
  ).bind(me.player_id, target.id, now).run();
  return requested;
}

// Writes the friendship both ways and drops the requests and declines between the two.
async function befriend(env, a, b, source, now) {
  await env.DB.batch([
    env.DB.prepare(
      'insert into friends (player_id, friend_id, source, created_at) values (?, ?, ?, ?) on conflict do nothing'
    ).bind(a, b, source, now),
    env.DB.prepare(
      'insert into friends (player_id, friend_id, source, created_at) values (?, ?, ?, ?) on conflict do nothing'
    ).bind(b, a, source, now),
    env.DB.prepare('delete from friend_requests where (from_id = ? and to_id = ?) or (from_id = ? and to_id = ?)').bind(a, b, b, a),
    env.DB.prepare('delete from friend_declines where (from_id = ? and to_id = ?) or (from_id = ? and to_id = ?)').bind(a, b, b, a),
  ]);
}

// The player asked accepts a request from `fromId`. Returns `{ ok: true, friend }` or `{ error }`.
export async function acceptFriendRequest(env, playerId, fromId, now = Date.now()) {
  const row = await env.DB.prepare(
    `select r.source as source, p.nickname as nickname
       from friend_requests r join players p on p.id = r.from_id
      where r.from_id = ? and r.to_id = ? and p.banned = 0`
  ).bind(fromId, playerId).first();
  if (!row) return { error: 'no_request' };
  if ((await friendCount(env, playerId)) >= MAX_FRIENDS) return { error: 'too_many_friends' };
  if ((await friendCount(env, fromId)) >= MAX_FRIENDS) return { error: 'friend_list_full' };
  await befriend(env, playerId, fromId, row.source, now);
  return { ok: true, friend: { id: fromId, nickname: row.nickname } };
}

// Removes the request and remembers the decline (only when there was a request, so the row always
// names two players).
export async function declineFriendRequest(env, playerId, fromId, now = Date.now()) {
  await env.DB.batch([
    env.DB.prepare(
      `insert into friend_declines (from_id, to_id, declined_at)
       select from_id, to_id, ? from friend_requests where from_id = ? and to_id = ?
       on conflict (from_id, to_id) do update set declined_at = excluded.declined_at`
    ).bind(now, fromId, playerId),
    env.DB.prepare('delete from friend_requests where from_id = ? and to_id = ?').bind(fromId, playerId),
  ]);
}

// Requests waiting for this player, newest first. Each carries only the asker's id (to
// answer it) and public name: a typed name is for friends, and the asker is not one yet.
export async function incomingRequests(env, playerId) {
  const { results } = await env.DB.prepare(
    `select p.id as id, p.nickname as nickname
       from friend_requests r join players p on p.id = r.from_id
      where r.to_id = ? and p.banned = 0
      order by r.created_at desc
      limit ?`
  ).bind(playerId, MAX_INCOMING_REQUESTS).all();
  return (results || []).map((row) => ({ id: row.id, nickname: publicNickname(row.id, row.nickname) }));
}

// Removes the friendship both ways, and any open request between the two, so only a new
// request that is accepted brings the friendship back.
// Removes the friendship both ways, any request between the two, and every open challenge between them (whoever sent
// it), so an ex-friend can no longer accept one. Returns the challenges it canceled.
export async function removeFriend(env, playerId, friendId, now = Date.now()) {
  const results = await env.DB.batch([
    env.DB.prepare('delete from friends where player_id = ? and friend_id = ?').bind(playerId, friendId),
    env.DB.prepare('delete from friends where player_id = ? and friend_id = ?').bind(friendId, playerId),
    env.DB.prepare('delete from friend_requests where (from_id = ? and to_id = ?) or (from_id = ? and to_id = ?)')
      .bind(playerId, friendId, friendId, playerId),
    cancelBetweenStatement(env, playerId, friendId, now),
  ]);
  return results[3].results || [];
}

// Rows for the Friends screen. Four flat queries (friends, "raced today", H2H vs me, who is
// around) instead of correlated subqueries, so the shape stays easy to reason about.
//
// Each friend carries two keys after the ones the first released client reads:
//   state         'online' | 'match' | null. What the friend is doing, and only if they chose to be
//                 seen: it comes from visibleStates (visibility.js), the list form of visibleTo. A
//                 hidden friend reads null whatever they are doing.
//   challengeable the friend's "let friends challenge me" switch. A setting, not activity, so it is
//                 the same for a hidden and a visible friend.
export async function friendsList(env, playerId, date, now = Date.now()) {
  const { results } = await env.DB.prepare(
    `select p.id as id, p.nickname as nickname, p.streak as streak, p.last_daily as lastDaily,
            p.best_streak as bestStreak, f.source as source, p.allow_challenges as allowChallenges
     from friends f
     join players p on p.id = f.friend_id
     where f.player_id = ? and p.banned = 0
     order by p.nickname collate nocase asc
     limit ?`
  )
    .bind(playerId, MAX_LIST)
    .all();

  const played = await env.DB.prepare(
    // Starts from this player's friends and reads each one's result by primary key (a few rows), instead of
    // reading every result of the day and looking each one up in `friends`. `cross join` fixes that order.
    `select r.player_id as id, count(*) as c
     from friends f
     cross join daily_results r on r.player_id = f.friend_id and r.date = ? and r.flagged = 0
     where f.player_id = ?
     group by r.player_id`
  )
    .bind(date, playerId)
    .all();
  const playedToday = new Set((played.results || []).map((row) => row.id));

  const versus = await env.DB.prepare(
    `select case when m.p1 = ? then m.p2 else m.p1 end as other,
            sum(case when m.winner = ? then 1 else 0 end) as wins,
            sum(case when m.winner is not null and m.winner != ? then 1 else 0 end) as losses
     from h2h_matches m
     where m.p1 = ? or m.p2 = ?
     group by other`
  )
    .bind(playerId, playerId, playerId, playerId, playerId)
    .all();
  const records = new Map((versus.results || []).map((row) => [row.other, row]));
  const states = await visibleStates(env, playerId, now);

  return results.map((row) => {
    const record = records.get(row.id);
    return {
      id: row.id,
      nickname: row.nickname,
      // A friend who has missed a day has no streak today, whatever number was stored at their last race.
      streak: liveStreak(row.streak, row.lastDaily, date),
      bestStreak: Number(row.bestStreak || 0),
      playedToday: playedToday.has(row.id),
      source: row.source,
      vsMe: {
        wins: Number((record && record.wins) || 0),
        losses: Number((record && record.losses) || 0),
      },
      state: states.get(row.id) || null,
      challengeable: Boolean(row.allowChallenges),
    };
  });
}

// ---- routes -------------------------------------------------------------

// GET /api/v1/friends → { friendCode, friends, pendingChallenges, requests }
// `requests` (incoming friend requests) comes last; older clients ignore it.
export async function friendsListRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;

  let code;
  try {
    code = await ensureFriendCode(env, auth.device.player_id);
  } catch {
    return jsonError('server_error', 500, request);
  }

  const friends = await friendsList(env, auth.device.player_id, todayUtc(now), now);
  const pending = await env.DB.prepare(
    "select count(*) as c from h2h_invites where to_id = ? and state in ('pending','deferred') and expires_at > ?"
  )
    .bind(auth.device.player_id, now)
    .first();

  const requests = await incomingRequests(env, auth.device.player_id);
  return json({ friendCode: code, friends, pendingChallenges: pending ? pending.c : 0, requests }, 200, request);
}

// POST /api/v1/friends { code } → { requested: true, friend: { nickname } } or, when the
// other player had already asked, { added: true, friend: { id, nickname } }. Apps released
// before requests existed read any 200 as "added" (see docs/FRIENDS_PROTOCOL.md).
export async function addFriendRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (auth.device.banned) return jsonError('banned', 403, request);
  if (!(await allow(env.RL_FRIENDS, auth.device.id))) return jsonError('rate_limited', 429, request);

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;

  const result = await addFriendByCode(env, auth.device, parsed.body ? parsed.body.code : undefined, now);
  if (result.error) {
    const status = result.error === 'bad_code' ? 400 : result.error === 'no_code' ? 404 : 409;
    return jsonError(result.error, status, request);
  }
  return json(result.added ? { added: true, friend: result.friend } : { requested: true, friend: result.friend }, 200, request);
}

// POST /api/v1/friends/requests/:id/accept (the player asked; :id is the asker)
export async function acceptRequestRoute(request, env, fromId, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (auth.device.banned) return jsonError('banned', 403, request);
  if (!ID_RE.test(String(fromId == null ? '' : fromId))) return jsonError('bad_friend', 400, request);
  const result = await acceptFriendRequest(env, auth.device.player_id, fromId, now);
  if (result.error) return jsonError(result.error, result.error === 'no_request' ? 404 : 409, request);
  return json({ added: true, friend: result.friend }, 200, request);
}

// POST /api/v1/friends/requests/:id/decline (the player asked). Idempotent.
export async function declineRequestRoute(request, env, fromId, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (!ID_RE.test(String(fromId == null ? '' : fromId))) return jsonError('bad_friend', 400, request);
  await declineFriendRequest(env, auth.device.player_id, fromId, now);
  return json({ declined: true }, 200, request);
}

// DELETE /api/v1/friends/:id. `ctx` is passed so the pushes about canceled challenges run after the response.
export async function removeFriendRoute(request, env, ctx, friendId, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (!ID_RE.test(String(friendId == null ? '' : friendId))) {
    return jsonError('bad_friend', 400, request);
  }
  const canceled = await removeFriend(env, auth.device.player_id, friendId, now);
  await closeCanceledChallenges(env, ctx, canceled);
  return json({ removed: true }, 200, request);
}

// POST /api/v1/friends/code/rotate
export async function rotateFriendCodeRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  try {
    const code = await rotateFriendCode(env, auth.device.player_id);
    return json({ friendCode: code }, 200, request);
  } catch {
    return jsonError('server_error', 500, request);
  }
}
