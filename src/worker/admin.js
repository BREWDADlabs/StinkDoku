// Moderation: force-reset a bad nickname.
//
// The route is INERT unless ADMIN_TOKEN is configured as a Worker secret, so a
// default deployment exposes nothing:
//
//   npx wrangler secret put ADMIN_TOKEN        # production
//   echo 'ADMIN_TOKEN="..."' >> .dev.vars      # local dev (gitignored)
//
// Body: { nickname: "Bad Name" } | { deviceId: "<uuid>" } and optional { ban: true }.
// Every matching player gets a fresh preset nickname. `ban` also takes the player off
// the leaderboards and their friends' lists, closes their live sockets, and stops them
// from adding friends, sending challenges, linking devices, racing the Daily and
// changing their nickname.

import { json, jsonError, nowMs, readJson } from './util.js';
import { sha256Hex, timingSafeEqual } from './auth.js';
import { generateNickname } from './nickname.js';
import { allow, clientKey } from './ratelimit.js';
import { tellHub } from './notify.js';
import { cancelAllForPlayerStatement } from './invites.js';
import { closeCanceledChallenges } from './challenges.js';

const UUID_RE = /^[0-9a-f-]{36}$/i;

// Constant-time comparison on equal-length hex digests (the raw strings may differ
// in length, which would leak the secret's length through an early return).
async function tokenMatches(provided, expected) {
  const [a, b] = await Promise.all([sha256Hex(String(provided)), sha256Hex(String(expected))]);
  return timingSafeEqual(a, b);
}

// A ban also ends what the player has open: their invitations are canceled through the normal path (each recipient's
// pop-up gets invite_gone and the lobby ends), and every room they are tracked in ends. Best effort per item.
async function endBannedActivity(env, ids, now) {
  const pending = []; // the pushes to recipients: collected here and awaited, there is no request context to run them after
  const ctx = { waitUntil: (work) => pending.push(work) };
  for (const id of ids) {
    try {
      const done = await cancelAllForPlayerStatement(env, id, now).all();
      await closeCanceledChallenges(env, ctx, done.results || []);
    } catch {
      // the invitations run out by themselves
    }
    try {
      const rooms = await env.DB.prepare('select room_code from active_rooms where player_id = ?').bind(id).all();
      for (const row of rooms.results || []) await env.ROOM.get(env.ROOM.idFromName(row.room_code)).endForPlayer(id).catch(() => {});
    } catch {
      // the rooms end by their own timers
    }
    try {
      await env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global')).dropPlayer(id); // out of the quick-match queue
    } catch {
      // the queue entry runs out in a minute
    }
  }
  await Promise.all(pending);
}

export async function adminNicknameResetRoute(request, env, now = nowMs(env)) {
  if (!env.ADMIN_TOKEN) {
    return jsonError('admin_disabled', 503, request, 'ADMIN_TOKEN is not configured');
  }
  // Token guesses are limited per client IP (5 a minute).
  if (!(await allow(env.RL_REGISTER, `admin:${clientKey(request)}`))) return jsonError('rate_limited', 429, request);
  if (!(await tokenMatches(request.headers.get('x-admin-token') || '', env.ADMIN_TOKEN))) {
    return jsonError('bad_admin_token', 401, request);
  }

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};
  const ban = body.ban === true;
  const deviceId = body.deviceId;
  const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : null;

  const deviceOk = typeof deviceId === 'string' && UUID_RE.test(deviceId);
  // A deviceId that is present but not a device id is refused: it must never fall through to a match by nickname.
  if (deviceId !== undefined && deviceId !== null && !deviceOk) return jsonError('bad_request', 400, request, 'deviceId is not a device id');
  if (!deviceOk && !nickname) {
    return jsonError('bad_request', 400, request, 'deviceId or nickname is required');
  }

  const targets = deviceOk
    ? await env.DB.prepare('select player_id as id from devices where id = ?').bind(deviceId).all()
    : await env.DB.prepare('select id from players where lower(nickname) = lower(?)').bind(nickname).all();

  // A device maps to its player, so de-duplicate in case several match one identity.
  const ids = [...new Set((targets.results || []).map((row) => row.id).filter(Boolean))];
  if (!ids.length) return json({ reset: 0, banned: 0 }, 200, request);

  const statements = ids.map((id) =>
    ban
      ? env.DB.prepare('update players set nickname = ?, banned = 1 where id = ?').bind(generateNickname(), id)
      : env.DB.prepare('update players set nickname = ? where id = ?').bind(generateNickname(), id)
  );
  await env.DB.batch(statements);
  // A banned player's live sockets close at once (4001); a new ticket is refused.
  if (ban) {
    await Promise.all(ids.map((id) => tellHub(env, null, id, 'closeAll')));
    await endBannedActivity(env, ids, now);
  }

  return json({ reset: ids.length, banned: ban ? ids.length : 0 }, 200, request);
}
