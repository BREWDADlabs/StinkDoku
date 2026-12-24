// Daily leaderboard.
//
//   GET /api/v1/daily/leaderboard?date=YYYY-MM-DD&limit=50&scope=global|friends
//   → { date, scope, total, entries: [{rank,nickname,elapsedMs,hints,mistakes}], me|null }
//
// Ordering: ranked time (elapsed + 10 s per hint + 5 s per mistake, src/shared/scoring.js),
// then elapsed_ms, then mistakes, then hints, then submitted_at.
// Flagged results and banned players are excluded. `scope=friends` restricts the board
// to the caller plus their friends, so it requires auth; `me` is filled whenever a
// valid `Authorization: Device <id>.<key>` header is present.

import { friendIdsOf, publicNickname } from './nickname.js';
import { json, jsonError, nowMs } from './util.js';
import { parseAuthHeader, requireDevice } from './auth.js';
import { boardRank, boardTop, boardTotal } from './board.js';
import { adjustedMs, penaltyMs } from '../shared/scoring.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_LIMIT = 50;

function utcDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export async function leaderboardRoute(request, env, now = nowMs(env)) {
  const url = new URL(request.url);
  const date = url.searchParams.get('date') || utcDate(now);
  if (!DATE_RE.test(date)) return jsonError('bad_date', 400, request);

  const scope = url.searchParams.get('scope') === 'friends' ? 'friends' : 'global';
  const friendsOnly = scope === 'friends';

  let limit = Number(url.searchParams.get('limit') || DEFAULT_LIMIT);
  if (!Number.isFinite(limit)) limit = DEFAULT_LIMIT;
  limit = Math.max(1, Math.min(100, Math.trunc(limit)));

  // The friends board has to know who "me" is; the global board only fills `me`
  // opportunistically when a valid header happens to be present.
  let viewer = null;
  if (friendsOnly || parseAuthHeader(request)) {
    const auth = await requireDevice(request, env, now);
    if (auth.response) {
      // The friends board needs the caller. The global board is public, so a failed sign-in only means no `me`, except
      // a limit: a device over its allowance gets the 429, not a free read.
      if (friendsOnly || auth.response.status === 429) return auth.response;
    } else {
      viewer = auth.device;
    }
  }

  // The queries (and what they cost) are in board.js. null = everyone, a player id = that player's friends board.
  const boardOf = friendsOnly ? viewer.player_id : null;
  const results = await boardTop(env, date, boardOf, limit);

  // A typed nickname is shown only to its owner and their friends; others see the player's preset-style name.
  const known = await friendIdsOf(env, viewer && viewer.player_id);
  const entries = results.map((row, index) => ({
    rank: index + 1,
    nickname: known.has(row.playerId) ? row.nickname : publicNickname(row.playerId, row.nickname),
    elapsedMs: row.elapsedMs,
    penaltyMs: penaltyMs(row.hints, row.mistakes),
    adjustedMs: adjustedMs(row.elapsedMs, row.hints, row.mistakes),
    hints: row.hints,
    mistakes: row.mistakes,
  }));

  const total = await boardTotal(env, date, boardOf);

  let me = null;
  if (viewer && viewer.banned === 0) {
    const mine = await env.DB.prepare(
      'select elapsed_ms, hints, mistakes, submitted_at, flagged from daily_results where player_id = ? and date = ?'
    ).bind(viewer.player_id, date).first();
    if (mine && mine.flagged === 0) {
      // On the friends board "me" is ranked within that board, not globally.
      const place = await boardRank(env, date, mine, boardOf, false);
      me = {
        rank: place.rank,
        elapsedMs: mine.elapsed_ms,
        penaltyMs: penaltyMs(mine.hints, mine.mistakes),
        adjustedMs: adjustedMs(mine.elapsed_ms, mine.hints, mine.mistakes),
      };
    }
  }

  return json({ date, scope, total, entries, me }, 200, request);
}
