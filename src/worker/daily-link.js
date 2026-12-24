// A Daily Race left running on a device that was linked to another player in the meantime.
//
// daily.js (frozen) accepts a result only when the start token carries the start time stored for the player and date,
// and times it from that stored row. A link merge keeps the surviving player's start row, so a device that started its
// race before the link holds a token for a start time that is no longer stored, and its result would be refused with
// bad_token. This wrapper recognises exactly that case: a token that is genuine (signed by this server) for THIS device
// and date, whose start row has since been replaced. The token itself carries the start it proves, so the stored row is
// set back to that start (only while the player has no result yet) and daily.js times the result from it: a device is
// always timed from its own real start, never from another device's later one. If a result is already saved, the token
// is re-signed for the stored row so the caller gets the saved result as always.
// The same wrapper holds the hints and mistakes of a result without a move log to 0..1000 (see clampedCounts).
import { parseAuthHeader, verifyDeviceCredentials } from './auth.js';
import { dailySubmitRoute } from './daily.js';
import { allow } from './ratelimit.js';
import { signToken, verifyToken } from './token.js';
import { nowMs, readJson } from './util.js';

// Answers the token to send on, or null when the request needs no change. Cheap checks first: a token that is not signed
// for the caller's own device and date costs no query at all, and the stored start is written only for a caller inside
// the device limit (its own counter, so the route's allowance is untouched) and only when it really differs.
async function alignStart(env, request, body) {
  const creds = parseAuthHeader(request);
  if (!creds || !env.TOKEN_SECRET || typeof body.startToken !== 'string' || typeof body.date !== 'string') return null;
  const claims = await verifyToken(env.TOKEN_SECRET, body.startToken);
  if (!claims || claims.deviceId !== creds.deviceId || claims.date !== body.date) return null;
  const device = await verifyDeviceCredentials(env, creds.deviceId, creds.deviceKey);
  if (!device) return null;
  const row = await env.DB.prepare('select started_at from daily_starts where player_id = ? and date = ?')
    .bind(device.player_id, body.date).first();
  if (!row || row.started_at === claims.startedAt) return null;
  const saved = await env.DB.prepare('select 1 as x from daily_results where player_id = ? and date = ?')
    .bind(device.player_id, body.date).first();
  if (saved) return signToken(env.TOKEN_SECRET, device.id, body.date, row.started_at);
  if (!(await allow(env.RL_DEVICE, `daily-align:${device.id}`))) return null; // over the limit: daily.js answers as it would
  const moved = await env.DB.prepare('update daily_starts set started_at = ? where player_id = ? and date = ? and started_at = ?')
    .bind(claims.startedAt, device.player_id, body.date, row.started_at).run();
  // Lost a race with another change of the row: let daily.js judge the token as it stands.
  return moved.meta && moved.meta.changes === 1 ? body.startToken : null;
}

// A result without a move log (an app from before the log) reports its own hints and mistakes, and daily.js stores
// them as sent. Nobody plays a thousand hints, so the numbers are held to 0..1000: a huge value could not rank
// anyone (the result is flagged without a log) but would sit in the table and in sums.
const MAX_COUNT = 1000;

function clampedCounts(body) {
  const out = {};
  for (const key of ['hints', 'mistakes']) {
    if (Number.isInteger(body[key]) && body[key] > MAX_COUNT) out[key] = MAX_COUNT;
  }
  return out;
}

// POST /api/v1/daily/submit
export async function dailySubmitAfterLink(request, env, now = nowMs(env)) {
  const parsed = await readJson(request.clone());
  const body = parsed.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return dailySubmitRoute(request, env, now);
  const startToken = await alignStart(env, request, body);
  const counts = clampedCounts(body);
  if (startToken === null && Object.keys(counts).length === 0) return dailySubmitRoute(request, env, now);
  const changed = { ...body, ...counts, ...(startToken ? { startToken } : {}) };
  const rebuilt = new Request(request.url, { method: request.method, headers: request.headers, body: JSON.stringify(changed) });
  return dailySubmitRoute(rebuilt, env, now);
}
