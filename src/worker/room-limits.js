// Limits that keep a head-to-head room from being used to farm wins or fill the database.
//
// A forfeit ends a match at once, so two sockets of one person could forfeit and rematch in a loop and write a
// recorded win every moment. A room therefore takes a limited number of matches, and a player has a limited number of
// recorded wins per hour. The match itself still plays and ends as usual: only the extra rematch is refused and the
// extra row is not written.
export const MAX_MATCHES_PER_ROOM = 20;
export const MAX_WINS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

// True when this room has already finished its allowance of matches.
export function roomIsSpent(state) {
  return (state.finishedCount || 0) >= MAX_MATCHES_PER_ROOM;
}

// True when a win for this player may still be written as a row (the player may be null for a draw).
export async function mayRecordWin(env, winnerId, now) {
  if (!winnerId) return true;
  const row = await env.DB.prepare('select count(*) as c from h2h_matches where winner = ? and ended_at > ?')
    .bind(winnerId, now - HOUR_MS).first();
  return !row || row.c < MAX_WINS_PER_HOUR;
}
