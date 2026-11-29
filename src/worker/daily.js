// Daily race puzzle.
//
// The race board for a UTC day comes from raceDaily in app/src/core/daily.ts: the practice board of the day until
// 2026-11-30, the graded race board (never the same as that day's practice) from 2026-12-01. It is generated once
// per day and cached in `daily_puzzles` with the engine that made it (and the solution, which is NEVER sent to
// clients), so a day that has been served keeps its board whatever changes later.
//
// Making a graded board costs far more work than one request is allowed (about 150 ms for a Sunday 9x9 against a
// limit near 10 ms), so a request never makes one: the boards of 2026-12-01 to 2036-12-31 were made ahead of time
// and are looked up in raceBoards.js. Only a date outside that table is made on the spot (the small 6x6 boards
// before 2026-12-01, which cost under a millisecond, and dates after 2036).

import { adjustedMs, penaltyMs } from '../shared/scoring.js';
import { boardRank } from './board.js';
import { todayUTC } from '../shared/puzzle.js';
// The game's own board code (app/src/core/daily.ts), so the phone finds the same solution the server stores.
import { raceDaily } from '../../app/src/core/daily.ts';
import { storedRaceBoard } from './race-board.js';
import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { signToken, verifyToken } from './token.js';
import { streakAfter } from './streak.js';

// Race move log. The client sends log: [msSinceStart, cell, 'd' | 'h'][] with its result: 'd' is a dragon tried
// on a square, 'h' a hint taken. With the check on, the server replays the log against the stored solution and counts
// the mistakes and hints itself instead of believing the numbers the client reports. A result sent without a log (older
// apps, or a race resumed after a restart) is accepted with the numbers the client reports.
export const RACE_LOG_CHECK = true;
// The environment variable exists so tests can run the check; it is not set in production.
export const raceLogOn = (env) => RACE_LOG_CHECK || (env && env.RACE_LOG_CHECK === '1');
export const MAX_LOG_ENTRIES = 400;

/**
 * Replays a move log against the solution. Returns { ok: true, mistakes, hints }, or { ok: false, reason } when the log
 * cannot be a real race: bad shape, or a row never solved.
 *
 * The times in the log are the device's own clock, so they are only checked for shape. A phone that corrects its clock
 * in the middle of a race writes a time that goes backwards or runs past the finish; that says nothing about the play,
 * and refusing the log would cost an honest player the day's race (the same log is sent on every retry). The ranked
 * time is the server's clock alone. Hints are counted, never refused: every one adds its penalty, so more of them can
 * only make the result slower.
 */
export function replayRaceLog(log, solution, n) {
  if (!Array.isArray(log) || log.length === 0 || log.length > MAX_LOG_ENTRIES) return { ok: false, reason: 'shape' };
  let mistakes = 0;
  let hints = 0;
  const solved = new Set();
  for (const entry of log) {
    if (!Array.isArray(entry) || entry.length !== 3) return { ok: false, reason: 'shape' };
    const [t, cell, kind] = entry;
    if (!Number.isInteger(t) || t < 0) return { ok: false, reason: 'shape' };
    if (kind === 'h') {
      if (!Number.isInteger(cell) || cell < -1 || cell >= n * n) return { ok: false, reason: 'shape' };
      hints += 1;
    } else if (kind === 'd') {
      if (!Number.isInteger(cell) || cell < 0 || cell >= n * n) return { ok: false, reason: 'shape' };
      const row = Math.floor(cell / n);
      if (solution[row] !== cell % n) mistakes += 1;
      else solved.add(row);
    } else return { ok: false, reason: 'shape' };
  }
  if (solved.size !== n) return { ok: false, reason: 'incomplete' };
  return { ok: true, mistakes, hints };
}

export const DAILY_N = 6;

/**
 * The race board of a date: looked up when the table holds it, made only when it does not.
 * `make` is the generator (a parameter so a test can count its calls).
 */
export const raceBoard = (date, make = raceDaily) => storedRaceBoard(date) ?? make(date);

function utcDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

// The start date must be today; yesterday is accepted only during the first
// 10 minutes after UTC midnight (players who started just before midnight).
export function isAcceptableStartDate(date, now) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const today = utcDate(now);
  if (date === today) return true;
  const yesterday = utcDate(now - 86_400_000);
  const msSinceMidnight = now - Date.parse(`${today}T00:00:00Z`);
  return date === yesterday && msSinceMidnight < 10 * 60 * 1000;
}


// Public daily puzzle for `date` ('YYYY-MM-DD'): `{ date, n, regions, engine }`.
// No solution. Generates and caches on first use.
export async function dailyFor(env, date, make = raceDaily) {
  const existing = await env.DB.prepare(
    'select date, n, regions, engine_ver from daily_puzzles where date = ?'
  ).bind(date).first();
  if (existing) {
    return { date: existing.date, n: existing.n, regions: JSON.parse(existing.regions), engine: existing.engine_ver };
  }
  const { puzzle, engine } = raceBoard(date, make);
  await env.DB.prepare(
    'insert into daily_puzzles (date, n, regions, solution, engine_ver) values (?, ?, ?, ?, ?) on conflict (date) do nothing'
  ).bind(date, puzzle.n, JSON.stringify(puzzle.regions), JSON.stringify(puzzle.solution), engine).run();
  return { date, n: puzzle.n, regions: puzzle.regions, engine };
}

// GET /api/v1/daily/today
export async function dailyTodayRoute(request, env, now = Date.now()) {
  const daily = await dailyFor(env, todayUTC());
  return json({ date: daily.date, n: daily.n, regions: daily.regions, engine: daily.engine, serverNow: now }, 200, request);
}

// POST /api/v1/daily/start — idempotent: the first start for a device+date wins,
// so refreshing/restarting never resets the ranked clock.
export async function dailyStartRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  // A banned player does not race: no start, so no result, no streak and no place on a board.
  if (auth.device.banned) return jsonError('banned', 403, request);
  if (!env.TOKEN_SECRET) {
    console.error('daily/start: TOKEN_SECRET is not configured');
    return jsonError('server_error', 500, request, 'Server misconfigured');
  }
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const date = parsed.body ? parsed.body.date : undefined;
  if (!isAcceptableStartDate(date, now)) return jsonError('wrong_date', 400, request);

  await env.DB.prepare(
    'insert into daily_starts (player_id, date, started_at) values (?, ?, ?) on conflict (player_id, date) do nothing'
  ).bind(auth.device.player_id, date, now).run();
  const row = await env.DB.prepare('select started_at from daily_starts where player_id = ? and date = ?')
    .bind(auth.device.player_id, date)
    .first();
  const startToken = await signToken(env.TOKEN_SECRET, auth.device.id, date, row.started_at);
  return json({ date, startToken, startedAt: row.started_at }, 200, request);
}

// Server-side solution for `date` (never sent to clients).
export async function dailySolution(env, date, make = raceDaily) {
  let row = await env.DB.prepare('select solution from daily_puzzles where date = ?').bind(date).first();
  if (!row) {
    await dailyFor(env, date, make);
    row = await env.DB.prepare('select solution from daily_puzzles where date = ?').bind(date).first();
  }
  return row ? JSON.parse(row.solution) : raceBoard(date, make).puzzle.solution;
}

// Rank among non-flagged, non-banned results for `date` in board order: ranked time, then
// elapsed_ms, then mistakes, then hints, then submitted_at. The queries are in board.js.
//
// Pass `{ playerId }` to rank inside that player's friends board (me + my friends)
// instead of the global board.
export function dailyRank(env, date, row, scope = null) {
  return boardRank(env, date, row, scope ? scope.playerId : null);
}

// The reply for a day this player already has a result for: 409 with the saved result.
async function alreadySubmitted(request, env, date, existing, streak, bestStreak) {
  const place = await dailyRank(env, date, existing);
  return json({
    accepted: true,
    elapsedMs: existing.elapsed_ms,
    penaltyMs: penaltyMs(existing.hints, existing.mistakes),
    adjustedMs: adjustedMs(existing.elapsed_ms, existing.hints, existing.mistakes),
    rank: place.rank,
    total: place.total,
    streak,
    bestStreak,
    flagged: existing.flagged === 1,
  }, 409, request);
}

/**
 * The time a person needs at least to place each dragon of a race board. A result faster than this for the board's
 * size is flagged (kept off the leaderboard): the boards and their solutions can be worked out by anyone who reads
 * the public code, so the clock is what tells a solved-by-hand race from a script. 2.5 s a dragon gives 15 s for 6x6
 * (the old flat limit) and 22.5 s for 9x9; the fastest real result so far was 17.3 s on a 6x6 board.
 */
export const HUMAN_MS_PER_DRAGON = 2500;

/** Under this many milliseconds a result is flagged: SUSPICIOUS_DAILY_MS, or more for a bigger board. */
export function suspiciousLimitMs(n, env) {
  return Math.max(Number(env.SUSPICIOUS_DAILY_MS || 15000), n * HUMAN_MS_PER_DRAGON);
}

// POST /api/v1/daily/submit — server-authoritative validation + streaks.
export async function dailySubmitRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const device = auth.device;
  // A race started before a ban is not taken either.
  if (device.banned) return jsonError('banned', 403, request);
  if (!env.TOKEN_SECRET) {
    console.error('daily/submit: TOKEN_SECRET is not configured');
    return jsonError('server_error', 500, request, 'Server misconfigured');
  }

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};
  const date = body.date;

  const claims = await verifyToken(env.TOKEN_SECRET, body.startToken);
  if (!claims || claims.deviceId !== device.id || claims.date !== date) {
    return jsonError('bad_token', 400, request);
  }

  const start = await env.DB.prepare('select started_at from daily_starts where player_id = ? and date = ?')
    .bind(device.player_id, date)
    .first();
  if (!start || start.started_at !== claims.startedAt) return jsonError('bad_token', 400, request);

  const elapsedMs = now - start.started_at;
  if (elapsedMs < 0 || elapsedMs > 24 * 60 * 60 * 1000) return jsonError('bad_token', 400, request);

  // One submission per PLAYER per day: return the existing result.
  const existing = await env.DB.prepare(
    'select elapsed_ms, hints, mistakes, submitted_at, flagged from daily_results where player_id = ? and date = ?'
  ).bind(device.player_id, date).first();
  if (existing) return alreadySubmitted(request, env, date, existing, device.streak, device.best_streak);

  const daily = await dailyFor(env, date);
  const n = daily.n;
  const dragons = body.dragons;
  if (!Array.isArray(dragons) || dragons.length !== n || !dragons.every((c) => Number.isInteger(c) && c >= 0 && c < n)) {
    return jsonError('wrong_solution', 400, request);
  }
  const solution = await dailySolution(env, date);
  if (!dragons.every((c, i) => c === solution[i])) return jsonError('wrong_solution', 400, request);

  const minMs = Number(env.MIN_DAILY_MS || 8000);
  const suspiciousMs = suspiciousLimitMs(n, env);
  if (elapsedMs < minMs) return jsonError('too_fast', 422, request);

  let hints = Number.isInteger(body.hints) && body.hints >= 0 ? body.hints : 0;
  let mistakes = Number.isInteger(body.mistakes) && body.mistakes >= 0 ? body.mistakes : 0;
  // With the move-log check on and a log sent, the log decides (see RACE_LOG_CHECK above). A result without a log (an
  // app from before the log, build 49 and older) is still accepted with the numbers it reports, and counts for the
  // player's own streak and result screen, but it is flagged: kept off the leaderboard, since its hints and mistakes
  // cannot be checked. Those players appear on the board again once they update.
  const logged = body.log !== undefined && body.log !== null;
  if (raceLogOn(env) && logged) {
    const replay = replayRaceLog(body.log, solution, n);
    if (!replay.ok) return jsonError('bad_log', 400, request);
    hints = replay.hints;
    mistakes = replay.mistakes;
  }
  // The ranked time, the too-fast rejection and the flagged mark all use the
  // server clock above. A client-reported timer is not an integrity check and
  // is not stored for new rows. The column stays so older rows, and a device
  // link that copies the better row, keep a value that was already saved.
  const clientMs = null;
  const flagged = elapsedMs < suspiciousMs || (raceLogOn(env) && !logged) ? 1 : 0;

  const counted = streakAfter(device.streak, device.last_daily, date);
  const streak = counted.streak;
  const bestStreak = Math.max(device.best_streak, streak);

  // `on conflict do nothing`: the same solve sent twice at the same moment (a double tap,
  // a retry, two linked devices) both pass the check above. The first insert wins and the
  // second gets the saved result back, as it would a moment later, instead of a failed
  // request. The streak update is the same for both, so running it twice changes nothing.
  const [inserted] = await env.DB.batch([
    env.DB.prepare(
      'insert into daily_results (player_id, date, elapsed_ms, client_ms, hints, mistakes, submitted_at, flagged) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict (player_id, date) do nothing'
    ).bind(device.player_id, date, elapsedMs, clientMs, hints, mistakes, now, flagged),
    env.DB.prepare('update players set streak = ?, best_streak = ?, last_daily = ? where id = ?')
      .bind(streak, bestStreak, counted.lastDaily, device.player_id),
  ]);
  if (inserted && inserted.meta && inserted.meta.changes === 0) {
    const saved = await env.DB.prepare(
      'select elapsed_ms, hints, mistakes, submitted_at, flagged from daily_results where player_id = ? and date = ?'
    ).bind(device.player_id, date).first();
    if (saved) return alreadySubmitted(request, env, date, saved, streak, bestStreak);
  }

  const place = await dailyRank(env, date, { elapsed_ms: elapsedMs, hints, mistakes, submitted_at: now });
  return json({ accepted: true, elapsedMs, penaltyMs: penaltyMs(hints, mistakes), adjustedMs: adjustedMs(elapsedMs, hints, mistakes), rank: place.rank, total: place.total, streak, bestStreak, flagged: flagged === 1 }, 200, request);
}
