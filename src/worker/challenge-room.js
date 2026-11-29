// What makes a friend challenge's room different from a room-code or quick-match room
// (docs/FRIENDS_PROTOCOL.md section 7). MatchRoom (room.js) calls these; a room made
// without `challenge` never reaches any of the rules here and behaves as it always did.
//
// A challenge room knows its two players (`state.challenge = { hostId, guestId }`), seats only
// them, starts its countdown by itself once both are connected and both are new clients (`auto`),
// and never starts a match with one of them missing.

import { tellHub } from './notify.js';

export const GUEST_WAIT_MS = 20_000; // after the accept, how long the guest has to connect before the host is told
export const REJOIN_MS = 60_000; // how long the lobby lasts after a countdown was called off

const SLOTS = ['p1', 'p2'];

// The `challenge` option of createRoom, checked: two different player ids, or nothing.
export function challengeOf(option) {
  const ok = option && typeof option.hostId === 'string' && typeof option.guestId === 'string' && option.hostId !== option.guestId;
  return ok ? { hostId: option.hostId, guestId: option.guestId } : null;
}

// May this player take a seat? Always in a room that is not a challenge. In a challenge room only
// its two players. A player who was merged into another since the room was made is not known to
// the room under the new id; the invitation row is (mergePlayers re-keys it), so it is asked once
// before anybody is refused.
export async function mayJoin(env, state, playerId) {
  const challenge = state.challenge;
  if (!challenge || playerId === challenge.hostId || playerId === challenge.guestId) return true;
  const row = await env.DB.prepare('select from_id, to_id from h2h_invites where room_code = ?').bind(state.code).first();
  if (!row || (row.from_id !== playerId && row.to_id !== playerId)) return false;
  state.challenge = { hostId: row.from_id, guestId: row.to_id };
  return true;
}

// Two players were merged: the room's host or guest may be the one that is gone.
export function rekeyChallenge(state, oldId, newId) {
  const challenge = state.challenge;
  if (!challenge || (challenge.hostId !== oldId && challenge.guestId !== oldId)) return false;
  if (challenge.hostId === oldId) challenge.hostId = newId;
  if (challenge.guestId === oldId) challenge.guestId = newId;
  return true;
}

function guestSeat(state) {
  return SLOTS.map((slot) => state.players[slot]).find((seat) => seat && seat.playerId === state.challenge.guestId) || null;
}

// A player took or retook a seat in a challenge room. `auto` is what this hello said, so a player
// who comes back with a newer app counts as new from then on. The guest arriving ends the wait.
export function seated(state, slot, auto) {
  const seat = state.players[slot];
  seat.auto = auto === true;
  if (seat.playerId === state.challenge.guestId) {
    state.guestLate = false;
    if (state.deadlines) state.deadlines.guest = null;
  }
}

// Does this room start by itself? Only a challenge room whose two seats are both new clients.
// With an old client in a seat everything is as it always was (Ready button, `ready` messages).
export function isAuto(state) {
  const { p1, p2 } = state.players || {};
  return Boolean(state.challenge && p1 && p2 && p1.auto && p2.auto);
}

export function bothConnected(state) {
  const { p1, p2 } = state.players || {};
  return Boolean(p1 && p2 && p1.connected && p2.connected);
}

// The start rule.
export function shouldStart(state) {
  return state.phase === 'lobby' && isAuto(state) && bothConnected(state);
}

// The `lobby` frame. In a challenge room it may carry a `reason`: the one given, else
// `guest_missing` for as long as the guest has not arrived 20 seconds after accepting.
export function lobbyFrame(state, players, reason) {
  const why = reason || (state.challenge && state.guestLate ? 'guest_missing' : null);
  return why ? { type: 'lobby', players, reason: why } : { type: 'lobby', players };
}

// The invitation was accepted (the accept route, after its D1 update). Answers whether the room
// can still take the guest: it must be a lobby whose own deadline has not passed, even if the
// alarm for that deadline has not run yet. In a challenge room whose guest is not connected it
// also starts the 20-second wait; `changed` says the state has to be stored.
export function guestAccepted(state, now) {
  const open = Boolean(state && state.phase === 'lobby' && state.deadlines && state.deadlines.lobby > now);
  if (!open || !state.challenge) return { ok: open, changed: false };
  const guest = guestSeat(state);
  if (guest && guest.connected) return { ok: true, changed: false };
  state.deadlines.guest = now + GUEST_WAIT_MS;
  return { ok: true, changed: true };
}

// Run from the room's alarm. True when the 20 seconds are over: the deadline is cleared, and if
// the guest is still not there the room remembers it (`guestLate`) so every lobby frame says so.
export function guestWaitOver(state, now) {
  const due = state.challenge && state.phase === 'lobby' && state.deadlines && state.deadlines.guest;
  if (typeof due !== 'number' || now < due) return false;
  state.deadlines.guest = null;
  const guest = guestSeat(state);
  state.guestLate = !(guest && guest.connected);
  return true;
}

// A countdown is called off: back to a lobby that lasts a minute. The start rule applies again.
export function backToLobby(state, now) {
  state.phase = 'lobby';
  state.startsAt = null;
  state.deadlines = { lobby: now + REJOIN_MS };
}

// ---- D1 (best effort: the room goes on if one of these fails) ----

// The row that lets "delete my data" and a merge find the room. In a challenge room it starts as
// "not playing", so friends do not see `match` for somebody who is only waiting in a lobby.
export function seatRow(env, playerId, code, now) {
  return env.DB.prepare(
    'insert into active_rooms (player_id, room_code, updated_at, playing) values (?, ?, ?, 0) on conflict (player_id, room_code) do update set updated_at = excluded.updated_at'
  ).bind(playerId, code, now).run();
}

// A challenge room's countdown began (playing) or its match ended or was called off (not
// playing). One statement on a transition, never on a timer. The players' hubs are told so
// friends of a visible player see `match` come and go.
export async function setPlaying(env, state, playing) {
  if (!state.challenge) return;
  try {
    const done = await env.DB.prepare('update active_rooms set playing = ? where room_code = ? returning player_id')
      .bind(playing ? 1 : 0, state.code)
      .all();
    for (const row of done.results || []) await tellHub(env, null, row.player_id, 'friendChanged', row.player_id);
  } catch {
    // Friends read a stale state until the next change; the match itself is not affected.
  }
}

// The lobby ended without a match: an invitation that is still open is canceled by nobody, and
// its recipient's pop-up closes.
export async function closeInvite(env, state, now) {
  if (!state.challenge) return;
  try {
    const done = await env.DB.prepare(
      "update h2h_invites set state = 'canceled', resolved_by = null, updated_at = ? where room_code = ? and state in ('pending','deferred') returning to_id"
    ).bind(now, state.code).all();
    for (const row of done.results || []) {
      await tellHub(env, null, row.to_id, 'push', { type: 'invite_gone', roomCode: state.code, state: 'canceled' });
    }
  } catch {
    // The invitation runs out by itself a minute before the lobby would have.
  }
}
