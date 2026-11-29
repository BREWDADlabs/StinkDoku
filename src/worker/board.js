// Daily board queries: the top of the board, its size and one result's place on it.
// Shared by the leaderboard route (leaderboard.js) and the race submit (daily.js).
//
// Two sets of queries give the same answers:
//   - the fast ones need migration 0010 (an index in ranked-time order, a small index of banned players and
//     trigger-kept counters), and read tens of rows where the old ones read every result of the day;
//   - the `legacy` ones are the queries the Worker shipped with before 0010. They need nothing from 0010.
// See docs/LEADERBOARD_READS.md for the measurements.
//
// Order of the board: ranked time (ADJUSTED_SQL), then elapsed_ms, mistakes, hints, submitted_at.
// Flagged results and banned players are left out. `viewerId` set = that player's friends board (them + friends).

import { adjustedMs, ADJUSTED_SQL } from '../shared/scoring.js';

/** Width of one counter band of ranked time. Must equal the `/ 3000` in migrations/0010_leaderboard_reads.sql. */
export const BOARD_BUCKET_MS = 3000;

const ORDER = `${ADJUSTED_SQL} asc, r.elapsed_ms asc, r.mistakes asc, r.hints asc, r.submitted_at asc`;
const KEY = `(${ADJUSTED_SQL}, r.elapsed_ms, r.mistakes, r.hints, r.submitted_at)`;
const keyOf = (row) => [adjustedMs(row.elapsed_ms, row.hints, row.mistakes), row.elapsed_ms, row.mistakes, row.hints, row.submitted_at];
const place = (result) => ({ rank: Number((result && result.ahead) || 0) + 1, total: Number((result && result.total) || 0) });

// ---- the queries from before migration 0010, unchanged -----------------------------------------------------------
// Used when 0010 has not been applied (see `orLegacy`) and by the tests, which check the fast queries against them.

const legacyFilter = (viewerId) => viewerId
  ? `r.date = ? and r.flagged = 0 and p.banned = 0
       and (r.player_id = ? or r.player_id in (select friend_id from friends where player_id = ?))`
  : 'r.date = ? and r.flagged = 0 and p.banned = 0';
const legacyBinds = (date, viewerId) => (viewerId ? [date, viewerId, viewerId] : [date]);

export const legacy = {
  async top(env, date, viewerId, limit) {
    const { results } = await env.DB.prepare(
      `select p.id as playerId, p.nickname as nickname, r.elapsed_ms as elapsedMs, r.hints as hints, r.mistakes as mistakes
     from daily_results r
     join players p on p.id = r.player_id
     where ${legacyFilter(viewerId)}
     order by ${ORDER}
     limit ?`
    ).bind(...legacyBinds(date, viewerId), limit).all();
    return results;
  },

  async total(env, date, viewerId) {
    const row = await env.DB.prepare(
      `select count(*) as c
     from daily_results r
     join players p on p.id = r.player_id
     where ${legacyFilter(viewerId)}`
    ).bind(...legacyBinds(date, viewerId)).first();
    return row ? row.c : 0;
  },

  async rank(env, date, row, viewerId) {
    const [adj, elapsed, mistakes, hints, submittedAt] = keyOf(row);
    const result = await env.DB.prepare(
      `select
       count(*) as total,
       coalesce(sum(case when (
         ${ADJUSTED_SQL} < ? or
         (${ADJUSTED_SQL} = ? and r.elapsed_ms < ?) or
         (${ADJUSTED_SQL} = ? and r.elapsed_ms = ? and r.mistakes < ?) or
         (${ADJUSTED_SQL} = ? and r.elapsed_ms = ? and r.mistakes = ? and r.hints < ?) or
         (${ADJUSTED_SQL} = ? and r.elapsed_ms = ? and r.mistakes = ? and r.hints = ? and r.submitted_at < ?)
       ) then 1 else 0 end), 0) as ahead
     from daily_results r
     join players p on p.id = r.player_id
     where ${legacyFilter(viewerId)}`
    ).bind(
      adj,
      adj, elapsed,
      adj, elapsed, mistakes,
      adj, elapsed, mistakes, hints,
      adj, elapsed, mistakes, hints, submittedAt,
      ...legacyBinds(date, viewerId)
    ).first();
    return place(result);
  },
};

// ROLLOUT SAFETY. Deploying the Worker and applying migration 0010 are separate steps and may happen in either order.
// Until 0010 is applied the counter tables do not exist and a fast query fails with "no such table: daily_board_...".
// In that case this request is answered with the old query instead: same response, old read cost. Nothing is
// remembered between requests, so the saving starts with the first request after 0010 is applied.
// This function, its two callers' second argument and `legacy` can go once no environment without migration 0010
// will run this Worker again.
async function orLegacy(fast, old) {
  try {
    return await fast();
  } catch (error) {
    if (!/no such (table|index)/i.test(String((error && error.message) || error))) throw error;
    return old();
  }
}

// ---- everyone: counters kept by the triggers of migration 0010 -----------------------------------------------------

// Results of banned players for the day, found from the (few) banned players through idx_players_banned and the
// daily_results primary key. The counters include them, so they are subtracted.
const BANNED_ROWS = `from players p
       cross join daily_results r on r.player_id = p.id and r.date = ?1 and r.flagged = 0
       where p.banned = 1`;
const TOTAL_SQL = `(coalesce((select total from daily_board_totals where date = ?1), 0)
       - (select count(*) ${BANNED_ROWS}))`;
// Results ahead of the key (?2 ranked time, ?3 elapsed, ?4 mistakes, ?5 hints, ?6 submitted_at): every band below
// the key's own band from the counters, plus the part of its own band that sorts before it (a short range of
// idx_daily_results_board_adj), minus banned players' results ahead of it.
const BAND = `(cast(?2 as integer) / ${BOARD_BUCKET_MS})`;
const AHEAD_SQL = `((select coalesce(sum(n), 0) from daily_board_buckets where date = ?1 and bucket < ${BAND})
       + (select count(*) from daily_results r
          where r.date = ?1 and r.flagged = 0 and ${ADJUSTED_SQL} >= ${BAND} * ${BOARD_BUCKET_MS} and ${ADJUSTED_SQL} <= ?2
            and ${KEY} < (?2, ?3, ?4, ?5, ?6))
       - (select count(*) ${BANNED_ROWS} and ${KEY} < (?2, ?3, ?4, ?5, ?6)))`;

// ---- friends board: start from the viewer and their friends, read each one's result by primary key ----------------
const FRIEND_ROWS = `from (select ?2 as pid union select friend_id from friends where player_id = ?2) s
       cross join daily_results r on r.player_id = s.pid and r.date = ?1 and r.flagged = 0
       join players p on p.id = r.player_id and p.banned = 0`;

/** Top `limit` rows: `[{ nickname, elapsedMs, hints, mistakes }]`. */
export async function boardTop(env, date, viewerId, limit) {
  // Everyone: the old statement is already right. With idx_daily_results_board_adj it walks the index in board
  // order and stops after `limit` rows; without the index it sorts the day, as before.
  if (!viewerId) return legacy.top(env, date, null, limit);
  const { results } = await env.DB.prepare(
    `select p.id as playerId, p.nickname as nickname, r.elapsed_ms as elapsedMs, r.hints as hints, r.mistakes as mistakes
     ${FRIEND_ROWS}
     order by ${ORDER}
     limit ?3`
  ).bind(date, viewerId, limit).all();
  return results;
}

/** Number of results on the board. */
export async function boardTotal(env, date, viewerId) {
  if (viewerId) {
    const row = await env.DB.prepare(`select count(*) as c ${FRIEND_ROWS}`).bind(date, viewerId).first();
    return row ? row.c : 0;
  }
  return orLegacy(async () => {
    const row = await env.DB.prepare(`select ${TOTAL_SQL} as c`).bind(date).first();
    return row ? row.c : 0;
  }, () => legacy.total(env, date, null));
}

/**
 * Place of `row` ({ elapsed_ms, hints, mistakes, submitted_at }) on the board: `{ rank, total }`.
 * `rank` is 1 + the number of results that sort strictly before it, so the row itself need not be on the board.
 * Pass `withTotal = false` when the caller already has the total (saves the count); do not use `total` then.
 */
export async function boardRank(env, date, row, viewerId = null, withTotal = true) {
  const key = keyOf(row);
  if (viewerId) {
    const result = await env.DB.prepare(
      `select count(*) as total, coalesce(sum(case when ${KEY} < (?3, ?4, ?5, ?6, ?7) then 1 else 0 end), 0) as ahead
       ${FRIEND_ROWS}`
    ).bind(date, viewerId, ...key).first();
    return place(result);
  }
  return orLegacy(async () => place(await env.DB.prepare(
    `select ${withTotal ? TOTAL_SQL : '0'} as total, ${AHEAD_SQL} as ahead`
  ).bind(date, ...key).first()), () => legacy.rank(env, date, row, null));
}
