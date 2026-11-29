// Privacy at the server boundary (docs/FRIENDS_PROTOCOL.md sections 3.3, 3.4 and 5).
//
// This file is the ONLY code that reads or writes `players.show_online`. Every response and every
// event that tells one player about another player's activity (online, in a match, looked at a
// challenge, said not now) must ask `visibleTo` first. A test fails if the column name appears in
// any other Worker file.

// True only when `subjectId` chose to be seen (show_online = 1), the two are friends, and the
// subject is not banned. One indexed query; the same statement runs for a hidden and a visible
// subject, so the caller's timing does not depend on the answer.
export async function visibleTo(env, viewerId, subjectId) {
  if (!viewerId || !subjectId || viewerId === subjectId) return false;
  const row = await env.DB.prepare(
    `select 1 as x
       from players p
       join friends f on f.player_id = ? and f.friend_id = p.id
      where p.id = ? and p.show_online = 1 and p.banned = 0`
  )
    .bind(viewerId, subjectId)
    .first();
  return Boolean(row);
}

// The player's own two switches, as the API names them. Defaults: hidden and challengeable.
export async function readPrivacy(env, playerId) {
  const row = await env.DB.prepare('select show_online, allow_challenges from players where id = ?')
    .bind(playerId)
    .first();
  return {
    showOnline: Boolean(row && row.show_online),
    allowChallenges: row ? Boolean(row.allow_challenges) : true,
  };
}

// Changes one or both switches (a key that is not a boolean is left as it is) and returns the
// stored values after the change, plus `flipped`: whether "show online" really changed, which is
// when friends have to be told.
export async function writePrivacy(env, playerId, change) {
  let flipped = false;
  if (typeof change.showOnline === 'boolean') {
    const value = change.showOnline ? 1 : 0;
    const done = await env.DB.prepare('update players set show_online = ? where id = ? and show_online != ?')
      .bind(value, playerId, value)
      .run();
    flipped = Boolean(done.meta && done.meta.changes === 1);
  }
  if (typeof change.allowChallenges === 'boolean') {
    await env.DB.prepare('update players set allow_challenges = ? where id = ?')
      .bind(change.allowChallenges ? 1 : 0, playerId)
      .run();
  }
  return { ...(await readPrivacy(env, playerId)), flipped };
}

// ---- Presence (FRIENDS_PROTOCOL.md section 6). The lease is written for every connected player,
// hidden ones too; the functions below are the only readers, and each applies the rule of visibleTo.

// Sets the player's lease (0 means "not connected") and answers, from the same statement, whether
// the player chose to be seen. A hidden player's connect and disconnect therefore cost this one
// write and no read of their own.
export async function writeLease(env, playerId, leaseUntil) {
  const row = await env.DB.prepare(
    `insert into presence (player_id, lease_until) values (?, ?)
     on conflict (player_id) do update set lease_until = excluded.lease_until
     returning (select p.show_online from players p where p.id = presence.player_id and p.banned = 0) as seen`
  )
    .bind(playerId, leaseUntil)
    .first();
  return Boolean(row && row.seen);
}

// The list form of visibleTo: of the viewer's friends, those who chose to be seen and are doing
// something now. Map of friend id to 'match' (a playing row in active_rooms) or 'online' (a live lease).
// A friend who is hidden, banned or idle is not in the map, so their state reads null.
export async function visibleStates(env, viewerId, now) {
  const { results } = await env.DB.prepare(
    `select p.id as id,
            exists (select 1 from active_rooms a where a.player_id = p.id and a.playing = 1) as inMatch,
            exists (select 1 from presence pr where pr.player_id = p.id and pr.lease_until > ?) as live
       from friends f
       join players p on p.id = f.friend_id
      where f.player_id = ? and p.show_online = 1 and p.banned = 0`
  )
    .bind(now, viewerId)
    .all();
  const states = new Map();
  for (const row of results || []) {
    if (row.inMatch) states.set(row.id, 'match');
    else if (row.live) states.set(row.id, 'online');
  }
  return states;
}

// Who is told when the subject's state changes: friends holding a live lease, and only if the
// subject may be seen. `gone` is for the one moment a subject stops being visible (switched to
// hidden, banned, deleted): the same friends are found once more so they can be told `null`.
// Answers { ids, inMatch }; an empty list for a hidden subject, after reading one row.
export async function audienceOf(env, subjectId, now, limit, gone = false) {
  const { results } = await env.DB.prepare(
    `select f.player_id as id,
            exists (select 1 from active_rooms a where a.player_id = p.id and a.playing = 1) as inMatch
       from players p
       join friends f on f.friend_id = p.id
       join presence pr on pr.player_id = f.player_id
      where p.id = ? and (? = 1 or (p.show_online = 1 and p.banned = 0)) and pr.lease_until > ?
      limit ?`
  )
    .bind(subjectId, gone ? 1 : 0, now, limit)
    .all();
  const rows = results || [];
  return { ids: rows.map((row) => row.id), inMatch: rows.some((row) => Boolean(row.inMatch)) };
}
