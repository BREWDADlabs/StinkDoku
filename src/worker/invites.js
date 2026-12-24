// Invitation rows and their state machine (docs/FRIENDS_PROTOCOL.md sections 2 and 4).
//
// D1 table `h2h_invites` is the single owner of an invitation's state. Stored states: pending,
// deferred, accepted, declined, canceled. "expired" is never stored: it is an open row (pending or
// deferred) whose expires_at has passed. Every transition is ONE conditional UPDATE; whether it
// changed a row decides who won. Nothing here moves a state backwards.

export const INVITE_TTL_MS = 9 * 60 * 1000; // the room lobby lives 10 minutes, so the room outlives the invite
export const INVITE_KEEP_MS = 10 * 60 * 1000; // a row (any state) is deleted this long after expires_at
export const MAX_PENDING = 20;

const OPEN = "('pending','deferred')";
const COLUMNS = 'room_code, from_id, to_id, n, state, resolved_by, shown_at, created_at, expires_at';

// owner: the column that must hold the caller. from: the states the event may leave. to: the state
// it produces (null: the state is not changed).
const EVENTS = {
  accept: { owner: 'to_id', from: OPEN, to: 'accepted' },
  decline: { owner: 'to_id', from: OPEN, to: 'declined' },
  defer: { owner: 'to_id', from: "('pending')", to: 'deferred' },
  shown: { owner: 'to_id', from: OPEN, to: null },
  cancel: { owner: 'from_id', from: OPEN, to: 'canceled' },
};

function transition(env, event, code, playerId, now) {
  const spec = EVENTS[event];
  const where = `where room_code = ? and ${spec.owner} = ? and state in ${spec.from} and expires_at > ? returning ${COLUMNS}`;
  if (event === 'shown') {
    return env.DB.prepare(`update h2h_invites set shown_at = coalesce(shown_at, ?) ${where}`).bind(now, code, playerId, now);
  }
  if (event === 'accept') {
    // consumed_at is still written so that anything reading the old column keeps working.
    return env.DB.prepare(`update h2h_invites set state = ?, resolved_by = ?, updated_at = ?, consumed_at = ? ${where}`)
      .bind(spec.to, playerId, now, now, code, playerId, now);
  }
  return env.DB.prepare(`update h2h_invites set state = ?, resolved_by = ?, updated_at = ? ${where}`)
    .bind(spec.to, playerId, now, code, playerId, now);
}

// The update changed nothing: decide from the row as it is now. A retry is the same player asking
// for the state they already produced (any of their devices); everything else that finds a closed
// invite lost to somebody, and is told so every time.
function settle(event, row, playerId, now) {
  if (!row) return { status: 404 };
  if (row.state === 'pending' || row.state === 'deferred') {
    if (row.expires_at <= now) return { status: 410, state: 'expired' };
    if (event === 'defer') return { status: 200, state: row.state }; // already deferred
    return null; // open and in time, yet the update missed it: the caller tries once more
  }
  if (row.state === EVENTS[event].to && row.resolved_by === playerId) return { status: 200, state: row.state };
  return { status: 409, state: row.state };
}

// The row as the event's owner may see it: one read by the room code and the owner column.
export function readInvite(env, event, code, playerId) {
  return env.DB.prepare(`select ${COLUMNS} from h2h_invites where room_code = ? and ${EVENTS[event].owner} = ?`)
    .bind(code, playerId)
    .first();
}

// Runs one event for one player. Answers { status, state, row, changed }:
//   200 it happened (changed: true) or it is a retry (changed: false)
//   409 a competing action won; `state` is what the invite is now
//   410 the invite ran out (`state` is 'expired'; the stored state is untouched)
//   404 no such invite for this player in this role
export async function applyEvent(env, event, code, playerId, now) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const done = await transition(env, event, code, playerId, now).all();
    if (done.meta && done.meta.changes === 1) {
      const row = done.results[0];
      return { status: 200, state: row.state, row, changed: true };
    }
    const row = await readInvite(env, event, code, playerId);
    const answer = settle(event, row, playerId, now);
    if (answer) return { ...answer, row, changed: false };
  }
  // Not reachable while states only move forward; refuse loudly instead of guessing an answer.
  throw new Error('invite_unsettled');
}

// Rows are kept for a while after they expire so a late retry still gets its 200, 409 or 410; after
// that they are deleted whatever their state, so the table is no lasting record of who challenged whom.
function purgeStatement(env, now) {
  return env.DB.prepare('delete from h2h_invites where expires_at <= ?').bind(now - INVITE_KEEP_MS);
}

export async function purgeStaleInvites(env, now = Date.now()) {
  await purgeStatement(env, now).run();
}

// The open, unexpired invites between two players: { mine } from `meId` and { theirs } to `meId`.
export async function openBetween(env, meId, friendId, now) {
  const { results } = await env.DB.prepare(
    `select room_code, from_id from h2h_invites
      where ((from_id = ? and to_id = ?) or (from_id = ? and to_id = ?)) and state in ${OPEN} and expires_at > ?`
  )
    .bind(meId, friendId, friendId, meId, now)
    .all();
  const rows = results || [];
  return {
    mine: rows.find((row) => row.from_id === meId) || null,
    theirs: rows.find((row) => row.from_id === friendId) || null,
  };
}

// Stores a new invitation in one batch: old rows are deleted, the challenger's other open invites
// are canceled (a challenger hosts one room at a time; resolved_by stays null because no tap did
// it), and the row is inserted unless the friend's own invite to the challenger got there first.
// Answers { stored, canceled: [{ room_code, to_id }] }. Throws the UNIQUE error when the same
// challenge was stored a moment earlier by another request (see `isUniqueError`); the batch is one
// transaction, so nothing was canceled in that case.
export async function createInvite(env, fromId, toId, roomCode, n, now = Date.now()) {
  const [, canceled, inserted] = await env.DB.batch([
    purgeStatement(env, now),
    env.DB.prepare(
      `update h2h_invites set state = 'canceled', resolved_by = null, updated_at = ?
        where from_id = ? and state in ${OPEN} and not (to_id = ? and expires_at > ?)
        returning room_code, to_id`
    ).bind(now, fromId, toId, now),
    env.DB.prepare(
      `insert into h2h_invites (room_code, from_id, to_id, n, created_at, expires_at, state, updated_at)
       select ?, ?, ?, ?, ?, ?, 'pending', ?
        where not exists (
          select 1 from h2h_invites where from_id = ? and to_id = ? and state in ${OPEN} and expires_at > ?)`
    ).bind(roomCode, fromId, toId, n, now, now + INVITE_TTL_MS, now, toId, fromId, now),
  ]);
  return { stored: Boolean(inserted.meta && inserted.meta.changes === 1), canceled: canceled.results || [] };
}

// Cancels every open invitation between two players, in both directions (one of them removed the other as a
// friend). resolved_by stays null because no tap on the invitation did it. Returns a statement for the caller's batch;
// its rows are the invitations it canceled.
export function cancelBetweenStatement(env, a, b, now) {
  return env.DB.prepare(
    `update h2h_invites set state = 'canceled', resolved_by = null, updated_at = ?
      where ((from_id = ? and to_id = ?) or (from_id = ? and to_id = ?)) and state in ${OPEN}
      returning room_code, from_id, to_id`
  ).bind(now, a, b, b, a);
}

// Cancels every open invitation a player sent or received (the player was banned). Same state change as the one for
// two removed friends; the caller closes the pop-ups and the lobbies with closeCanceledChallenges.
export function cancelAllForPlayerStatement(env, playerId, now) {
  return env.DB.prepare(
    `update h2h_invites set state = 'canceled', resolved_by = null, updated_at = ?
      where (from_id = ? or to_id = ?) and state in ${OPEN}
      returning room_code, from_id, to_id`
  ).bind(now, playerId, playerId);
}

export function isUniqueError(error) {
  return /UNIQUE constraint failed/i.test(String((error && error.message) || error));
}

// D1 refuses every query once the account's free daily rows are used up (the text is Cloudflare's).
export function isQuotaError(error) {
  return /free tier daily row (read|write) limit/i.test(String((error && error.message) || error));
}

// `challenges` of GET /friends/challenges: open, unexpired invitations to this player.
export async function pendingInvites(env, toId, now = Date.now()) {
  const { results } = await env.DB.prepare(
    `select i.room_code as roomCode, i.n as n, i.from_id as fromId, p.nickname as fromNickname,
            i.created_at as createdAt, i.expires_at as expiresAt, i.state as state, i.shown_at as shownAt
       from h2h_invites i
       join players p on p.id = i.from_id
      where i.to_id = ? and i.state in ${OPEN} and i.expires_at > ? and p.banned = 0
      order by i.created_at desc
      limit ?`
  )
    .bind(toId, now, MAX_PENDING)
    .all();
  return results || [];
}

// What the challenger may be told about their own invitation. `visible` is visibleTo(challenger,
// recipient): a hidden recipient's invitation only ever reads "sent" until it is accepted.
export function outgoingStatus(row, visible) {
  if (row.state === 'accepted') return 'accepted';
  if (!visible) return 'sent';
  if (row.state === 'declined') return 'declined';
  if (row.shownAt != null) return 'shown';
  return row.state === 'deferred' ? 'deferred' : 'sent';
}

// The challenger's own newest invitation that is still worth showing (at most one), without `status`.
export async function outgoingInvite(env, fromId, now = Date.now()) {
  return env.DB.prepare(
    `select i.room_code as roomCode, i.n as n, i.to_id as toId, p.nickname as toNickname,
            i.created_at as createdAt, i.expires_at as expiresAt, i.state as state, i.shown_at as shownAt
       from h2h_invites i
       join players p on p.id = i.to_id
      where i.from_id = ? and i.expires_at > ? and i.state != 'canceled'
      order by i.created_at desc
      limit 1`
  )
    .bind(fromId, now)
    .first();
}
