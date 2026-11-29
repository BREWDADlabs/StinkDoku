// Head-to-head stats.
//
//   GET /api/v1/h2h/stats → { wins, losses, recent: [{opponent, won, reason, endedAt}] }

import { friendIdsOf, publicNickname } from './nickname.js';
import { json } from './util.js';
import { requireDevice } from './auth.js';

export async function h2hRecord(env, playerId) {
  const row = await env.DB.prepare(
    `select
       coalesce(sum(case when winner = ? then 1 else 0 end), 0) as wins,
       coalesce(sum(case when (p1 = ? or p2 = ?) and winner is not null and winner != ? then 1 else 0 end), 0) as losses
     from h2h_matches
     where p1 = ? or p2 = ?`
  ).bind(playerId, playerId, playerId, playerId, playerId, playerId).first();
  return { wins: Number((row && row.wins) || 0), losses: Number((row && row.losses) || 0) };
}

export async function h2hStatsRoute(request, env) {
  const auth = await requireDevice(request, env);
  if (auth.response) return auth.response;
  const playerId = auth.device.player_id;
  const record = await h2hRecord(env, playerId);

  const { results } = await env.DB.prepare(
    `select r.reason as reason, r.ended_at as endedAt, r.winner as winner, p.nickname as opponent, p.id as opponentId
     from h2h_matches r
     left join players p on p.id = (case when r.p1 = ? then r.p2 else r.p1 end)
     where r.p1 = ? or r.p2 = ?
     order by r.ended_at desc
     limit 5`
  ).bind(playerId, playerId, playerId).all();

  const known = await friendIdsOf(env, playerId);
  const recent = results.map((row) => ({
    opponent: row.opponent ? (known.has(row.opponentId) ? row.opponent : publicNickname(row.opponentId, row.opponent)) : 'deleted',
    won: row.winner === playerId,
    reason: row.reason,
    endedAt: row.endedAt,
  }));

  return json({ wins: record.wins, losses: record.losses, recent }, 200, request);
}
