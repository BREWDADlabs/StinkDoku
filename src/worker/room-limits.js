import { rekeyChallenge } from './challenge-room.js';

// Limits that keep a head-to-head room from being used to farm wins or fill the database.
//
// A forfeit ends a match at once, so two sockets of one person could forfeit and rematch in a loop and write a
// recorded win every moment. A room therefore takes a limited number of matches, and a player has a limited number of
// recorded wins per hour. The match itself still plays and ends as usual: only the extra rematch is refused and the
// extra row is not written. A pair that really plays one match after another needs about 15 s a match at the quickest, so the
// room cap sits well above what a long session reaches; rows written stay bounded by the wins cap below whatever it is.
export const MAX_MATCHES_PER_ROOM = 100;
export const MAX_WINS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

// True when this room has already finished its allowance of matches.
export function roomIsSpent(state) {
  return (state.finishedCount || 0) >= MAX_MATCHES_PER_ROOM;
}

// True when a win for this player may still be written as a row. A draw has no winner, so it is counted against the
// two players instead (`players`): the same pair cannot write draw rows without limit either.
export async function mayRecordWin(env, winnerId, now, players = []) {
  if (!winnerId) {
    const ids = players.filter((id) => typeof id === 'string' && id);
    if (ids.length === 0) return true;
    const marks = ids.map(() => '?').join(', ');
    const drawn = await env.DB.prepare(
      `select count(*) as c from h2h_matches where winner is null and ended_at > ? and (p1 in (${marks}) or p2 in (${marks}))`
    ).bind(now - HOUR_MS, ...ids, ...ids).first();
    return !drawn || drawn.c < MAX_WINS_PER_HOUR;
  }
  const row = await env.DB.prepare('select count(*) as c from h2h_matches where winner = ? and ended_at > ?')
    .bind(winnerId, now - HOUR_MS).first();
  return !row || row.c < MAX_WINS_PER_HOUR;
}

// ---- a player who deleted their data ----
//
// "Delete my data" ends the room and the database scrubs the match rows, but the room keeps the seat. A later rematch
// would start a new match under the deleted id and write that id back into the database. So the seat is scrubbed at
// once (the id becomes `deleted`, like the scrubbed rows) and a room with such a seat plays no further match.
export const DELETED_ID = 'deleted';
// What the other player's screen shows for the seat afterwards: the deleted player's name is gone from the room too.
export const DELETED_NICKNAME = 'Dragon';

export function scrubPlayer(state, playerId) {
  for (const slot of ['p1', 'p2']) {
    const seat = state.players && state.players[slot];
    if (seat && seat.playerId === playerId) Object.assign(seat, { playerId: DELETED_ID, deviceId: null, nickname: DELETED_NICKNAME, connected: false, ready: false });
  }
  rekeyChallenge(state, playerId, DELETED_ID);
  state.rematchVotes = {};
}

export function hasDeletedPlayer(state) {
  return ['p1', 'p2'].some((slot) => state.players && state.players[slot] && state.players[slot].playerId === DELETED_ID);
}

// The error code that stops a new match in a finished room, or null when one may start.
export function rematchBlock(state) {
  if (hasDeletedPlayer(state)) return 'no_rematch';
  return roomIsSpent(state) ? 'rematch_limit' : null;
}
