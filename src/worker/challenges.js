// Friend challenges (docs/FRIENDS_PROTOCOL.md sections 3.5 to 3.9): a normal head-to-head
// room plus an invitation row in D1 addressed to one friend. The row's state machine is in
// invites.js; this file is the HTTP routes around it.
//
// Order in every route: D1 first, then the answer, then `notify` (best effort, after the response).
// What the challenger is told about a recipient who did not choose to be seen goes through
// `visibleTo`.

import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { allow } from './ratelimit.js';
import { ROOM_CODE_RE, createRoom } from './rooms.js';
import { notify } from './notify.js';
import { visibleTo } from './visibility.js';
import {
  INVITE_TTL_MS, applyEvent, createInvite, isQuotaError, isUniqueError, openBetween, outgoingInvite, outgoingStatus,
  pendingInvites, readInvite,
} from './invites.js';

export { createInvite, pendingInvites, purgeStaleInvites } from './invites.js';
export const CHALLENGE_TTL_MS = INVITE_TTL_MS;

const UUID_RE = /^[0-9a-f-]{36}$/i;
const CREATE_ATTEMPTS = 3;

function roomStub(env, code) {
  return env.ROOM.get(env.ROOM.idFromName(code));
}

// Asks the room itself whether it can still take the guest: it must be a lobby whose own deadline
// has not passed. A challenge room also starts the host's 20-second wait for the guest here.
async function roomTakesGuest(env, code) {
  try {
    return Boolean((await roomStub(env, code).guestAccepted()).ok);
  } catch {
    return false;
  }
}

// The body of every invitation answer that is not a plain 200.
function refusal(request, result) {
  if (result.status === 409) return json({ error: 'invite_conflict', state: result.state }, 409, request);
  if (result.status === 410) return json({ error: 'invite_expired', state: 'expired' }, 410, request);
  return jsonError('no_challenge', 404, request);
}

// Tells the challenger what the recipient did, but only when the recipient chose to be seen. The
// check runs after the response, inside notify.
function tellChallenger(env, ctx, row, status) {
  notify(env, ctx, row.from_id, async () =>
    (await visibleTo(env, row.from_id, row.to_id)) ? { type: 'invite_status', roomCode: row.room_code, status } : null
  );
}

// accept, shared by the accept route, the old dismiss route and a crossing challenge. After the row
// is accepted the room must still be in its lobby; if it is not, the answer is 410 and the row stays
// accepted (a state never moves backwards).
async function acceptInvite(env, ctx, code, playerId, now) {
  const result = await applyEvent(env, 'accept', code, playerId, now);
  if (!result.changed) return result;
  // The pop-up closes on the recipient's other devices.
  notify(env, ctx, playerId, { type: 'invite_gone', roomCode: code, state: 'accepted' });
  if (!(await roomTakesGuest(env, code))) return { ...result, status: 410, state: 'expired' };
  // Accepting is the recipient's own choice to appear, so this one is always sent.
  notify(env, ctx, result.row.from_id, { type: 'invite_status', roomCode: code, status: 'accepted' });
  return result;
}

// Steps 3 to 5 of section 3.5. Answers a room code, or null when no room or no invitation could be made.
async function settleChallenge(env, ctx, device, friendId, n, now) {
  const me = device.player_id;
  let roomCode = null;
  for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
    const open = await openBetween(env, me, friendId, now);
    if (open.theirs) {
      // Crossing invites: the friend already challenged this player, so join that room.
      const joined = await acceptInvite(env, ctx, open.theirs.room_code, me, now);
      if (joined.status === 200) return joined.row.room_code;
      continue;
    }
    if (open.mine) return open.mine.room_code;
    if (!roomCode) {
      try {
        roomCode = await createRoom(env, n, { challenge: { hostId: me, guestId: friendId } });
      } catch {
        return null;
      }
    }
    let made;
    try {
      made = await createInvite(env, me, friendId, roomCode, n, now);
    } catch (error) {
      if (isUniqueError(error)) continue; // the same challenge was stored a moment ago: read it
      throw error;
    }
    for (const gone of made.canceled) {
      notify(env, ctx, gone.to_id, { type: 'invite_gone', roomCode: gone.room_code, state: 'canceled' });
    }
    if (!made.stored) continue; // the friend's invite landed first: accept it on the next round
    notify(env, ctx, friendId, {
      type: 'invite',
      invite: {
        roomCode, n, fromId: me, fromNickname: device.nickname, createdAt: now, expiresAt: now + INVITE_TTL_MS,
        state: 'pending', shownAt: null,
      },
    });
    return roomCode;
  }
  return null;
}

async function createChallenge(request, env, ctx, now) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (auth.device.banned) return jsonError('banned', 403, request);
  if (!(await allow(env.RL_CHALLENGE, auth.device.id))) return jsonError('rate_limited', 429, request);

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};
  const friendId = body.friendId;
  if (!UUID_RE.test(String(friendId == null ? '' : friendId))) return jsonError('bad_friend', 400, request);

  const friend = await env.DB.prepare(
    `select p.allow_challenges as allowed
       from friends f join players p on p.id = f.friend_id
      where f.player_id = ? and f.friend_id = ?`
  )
    .bind(auth.device.player_id, friendId)
    .first();
  if (!friend) return jsonError('not_friends', 403, request);
  // A setting, not activity: the same answer whether or not the friend chose to be seen.
  if (!friend.allowed) return jsonError('challenges_off', 403, request);

  const n = [5, 6, 7, 8, 9].includes(body.n) ? body.n : 6;
  const roomCode = await settleChallenge(env, ctx, auth.device, friendId, n, now);
  if (!roomCode) return jsonError('room_error', 500, request);
  // Nothing but the room code: no word on whether the friend is connected, visible or busy.
  return json({ roomCode }, 200, request);
}

// POST /api/v1/h2h/challenge { friendId, n? } -> { roomCode }
export async function createChallengeRoute(request, env, ctx, now = nowMs(env)) {
  try {
    return await createChallenge(request, env, ctx, now);
  } catch (error) {
    if (isQuotaError(error)) return jsonError('friends_resting', 503, request);
    throw error;
  }
}

// The two lists of GET /friends/challenges. The live socket's `hello` carries exactly the same.
export async function challengeLists(env, me, now) {
  const challenges = await pendingInvites(env, me, now);
  const own = await outgoingInvite(env, me, now);
  const outgoing = [];
  if (own) {
    const visible = own.state === 'accepted' || (await visibleTo(env, me, own.toId));
    outgoing.push({
      roomCode: own.roomCode, n: own.n, toId: own.toId, toNickname: own.toNickname, createdAt: own.createdAt,
      expiresAt: own.expiresAt, status: outgoingStatus(own, visible),
    });
  }
  return { challenges, outgoing };
}

// GET /api/v1/friends/challenges -> { challenges, outgoing }
export async function challengesRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  return json(await challengeLists(env, auth.device.player_id, now), 200, request);
}

async function signedInForCode(request, env, code, now) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return { response: auth.response };
  if (!ROOM_CODE_RE.test(String(code == null ? '' : code))) return { response: jsonError('no_challenge', 404, request) };
  return { playerId: auth.device.player_id };
}

// POST /api/v1/friends/challenges/:code/{accept|decline|defer|shown} (the recipient)
export async function inviteActionRoute(request, env, ctx, code, action, now = nowMs(env)) {
  const who = await signedInForCode(request, env, code, now);
  if (who.response) return who.response;
  if (action === 'accept') {
    const accepted = await acceptInvite(env, ctx, code, who.playerId, now);
    if (accepted.status !== 200) return refusal(request, accepted);
    return json({ state: 'accepted', roomCode: accepted.row.room_code, n: accepted.row.n }, 200, request);
  }
  const result = await applyEvent(env, action, code, who.playerId, now);
  if (result.status !== 200) return refusal(request, result);
  if (result.changed) {
    if (action === 'decline') {
      notify(env, ctx, who.playerId, { type: 'invite_gone', roomCode: code, state: 'declined' });
      tellChallenger(env, ctx, result.row, 'declined');
    } else if (action === 'defer') {
      tellChallenger(env, ctx, result.row, 'deferred');
    } else if (result.row.shown_at === now) {
      tellChallenger(env, ctx, result.row, 'shown'); // only the first time the pop-up is put on screen
    }
  }
  return json({ state: result.state }, 200, request);
}

// DELETE /api/v1/h2h/challenge/:code (the challenger cancels)
export async function cancelChallengeRoute(request, env, ctx, code, now = nowMs(env)) {
  const who = await signedInForCode(request, env, code, now);
  if (who.response) return who.response;
  let result = await applyEvent(env, 'cancel', code, who.playerId, now);
  if (result.changed) {
    notify(env, ctx, result.row.to_id, { type: 'invite_gone', roomCode: code, state: 'canceled' });
    // A cancel that worked reads the row once more, as a cancel that found the invite closed does,
    // so the two cannot be told apart by how long they take (see the next comment).
    await readInvite(env, 'cancel', code, who.playerId);
  }
  // "They said not now" would tell the challenger that a hidden friend is there, so it reads as a
  // normal cancel. The stored state stays declined. The privacy read runs for every invite that
  // exists, whatever its state: each `200 canceled` costs the same three statements.
  const visible = result.row ? await visibleTo(env, who.playerId, result.row.to_id) : false;
  if (result.status === 409 && result.state === 'declined' && !visible) {
    result = { ...result, status: 200, state: 'canceled' };
  }
  if (result.row) {
    // The host is leaving: the room ends itself if it is still a lobby, whether or not the host ever
    // opened a socket to it. From the countdown on it does nothing, so a cancel never ends a match.
    // This is so whatever the invitation's own answer is (accepted, declined, run out): a room whose
    // host has left would otherwise sit there until its lobby timer.
    try {
      await roomStub(env, code).endLobbyForHost(who.playerId);
    } catch {
      // The room is gone already.
    }
  }
  if (result.status !== 200) return refusal(request, result);
  return json({ state: 'canceled' }, 200, request);
}

// Invitations canceled because the two are no longer friends (friends.js): each recipient's pop-up closes, and each
// room ends if it is still a lobby, so the ex-friend cannot join it and nobody waits in it.
export async function closeCanceledChallenges(env, ctx, rows) {
  for (const row of rows) {
    notify(env, ctx, row.to_id, { type: 'invite_gone', roomCode: row.room_code, state: 'canceled' });
    try {
      await roomStub(env, row.room_code).endLobbyForHost(row.from_id);
    } catch {
      // The room is gone already.
    }
  }
}

// DELETE /api/v1/friends/challenges/:code. The released v106 app calls this when it joins a
// challenge, so it is the same as accept. That app only knew 200 and 404.
export async function dismissChallengeRoute(request, env, ctx, code, now = nowMs(env)) {
  const who = await signedInForCode(request, env, code, now);
  if (who.response) return who.response;
  const accepted = await acceptInvite(env, ctx, code, who.playerId, now);
  if (accepted.status !== 200) return jsonError('no_challenge', 404, request);
  return json({ dismissed: true, state: 'accepted', roomCode: accepted.row.room_code }, 200, request);
}
