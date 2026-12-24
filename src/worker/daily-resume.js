// Picking a Daily Race up again after midnight UTC.
//
// A race belongs to the day it started on: its start row, its board and its token are that day's, and a result is ranked on
// that day's board. The client keeps an unfinished race in the save and, to resume it, asks `start` for a fresh token (the same
// start time comes back) and `today` for the board. daily.js (frozen) answers `start` for yesterday only in the ten minutes
// after midnight, and `today` only with the new day's board, so a race left over midnight could not be resumed.
//
// Two additions, both only for YESTERDAY and neither able to start a clock:
//   POST /daily/start { date: yesterday }  an existing start row is handed out again as a token, up to 24 hours after that
//                                          start (the longest a result is accepted, see dailySubmitRoute). No row, no token.
//   GET  /daily/today?date=yesterday       yesterday's board, public like today's (never its solution).
// Everything else goes to daily.js unchanged, so an app that sends neither sees no difference.
import { requireDevice } from './auth.js';
import { dailyFor, dailyStartRoute, dailyTodayRoute, isAcceptableStartDate } from './daily.js';
import { signToken } from './token.js';
import { json, jsonError, nowMs, readJson } from './util.js';

const DAY_MS = 86_400_000; // the longest dailySubmitRoute takes a result after a start
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// True for yesterday's date once the ten minutes daily.js allows are over.
const isLateYesterday = (date, now) => typeof date === 'string' && DATE_RE.test(date) && date === utcDate(now - DAY_MS) && !isAcceptableStartDate(date, now);

// POST /api/v1/daily/start
export async function dailyStartWithResume(request, env, now = nowMs(env)) {
  const parsed = await readJson(request.clone());
  const date = parsed.body ? parsed.body.date : undefined;
  if (!isLateYesterday(date, now)) return dailyStartRoute(request, env, now);

  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (auth.device.banned) return jsonError('banned', 403, request);
  if (!env.TOKEN_SECRET) return jsonError('server_error', 500, request, 'Server misconfigured');
  const row = await env.DB.prepare('select started_at from daily_starts where player_id = ? and date = ?')
    .bind(auth.device.player_id, date).first();
  if (!row || now - row.started_at > DAY_MS) return jsonError('wrong_date', 400, request);
  const startToken = await signToken(env.TOKEN_SECRET, auth.device.id, date, row.started_at);
  return json({ date, startToken, startedAt: row.started_at }, 200, request);
}

// GET /api/v1/daily/today[?date=yesterday]
export async function dailyTodayWithDate(request, env, now = nowMs(env)) {
  const date = new URL(request.url).searchParams.get('date');
  if (date === null || !isLateYesterday(date, now)) return dailyTodayRoute(request, env); // as before, on its own clock
  const daily = await dailyFor(env, date);
  return json({ date: daily.date, n: daily.n, regions: daily.regions, engine: daily.engine, serverNow: now }, 200, request);
}
