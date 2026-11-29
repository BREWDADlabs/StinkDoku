// Friends Live socket sign-in (docs/FRIENDS_PROTOCOL.md sections 3.1 and 3.2).
//
//   POST /api/v1/live/ticket  a signed ticket that lives 30 seconds and opens one socket
//   GET  /api/v1/live/ws      the socket; the ticket travels in the Sec-WebSocket-Protocol header
//
// The ticket is a credential. It is never logged, never put in a URL and never sent back in a
// response header: nothing in this file or in hub.js passes it to `console` or builds a URL from it.

import { corsHeaders, jsonError, nowMs } from './util.js';
import { requireDevice } from './auth.js';
import { allow } from './ratelimit.js';
import { payloadSigned, randomBase64Url, signPayload } from './token.js';

export const LIVE_PROTOCOL = 'sd-live';
export const TICKET_TTL_MS = 30_000;

const MODES = ['ws', 'poll', 'off'];
const TICKET_RE = /^live1\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(\d{10,16})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

function seconds(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 10 && n <= 3600 ? n : fallback;
}

// The live settings from the Worker variables. LIVE_MODE is the kill switch: a missing value is
// `ws`, and a value that is none of the three turns live features off rather than leaving them on.
export function liveSettings(env) {
  const raw = env.LIVE_MODE == null ? 'ws' : String(env.LIVE_MODE).trim().toLowerCase();
  let leaseS = seconds(env.LIVE_LEASE_S, 240);
  let renewS = seconds(env.LIVE_RENEW_S, 180);
  // A lease must outlive the gap between two renewals, or every player would flicker offline.
  if (renewS >= leaseS) [leaseS, renewS] = [240, 180];
  return { mode: MODES.includes(raw) ? raw : 'off', leaseS, renewS };
}

export async function signLiveTicket(secret, { playerId, deviceId, exp, nonce }) {
  const payload = `live1.${playerId}.${deviceId}.${exp}.${nonce}`;
  return `${payload}.${await signPayload(secret, payload)}`;
}

// Returns `{ playerId, deviceId, exp, nonce }` for a well-formed, correctly signed ticket that has
// not run out, else null. Whether its nonce was used before is the hub's check.
export async function verifyLiveTicket(secret, ticket, now) {
  const match = secret ? TICKET_RE.exec(String(ticket == null ? '' : ticket)) : null;
  if (!match) return null;
  const [, playerId, deviceId, expRaw, nonce, signature] = match;
  if (!(await payloadSigned(secret, `live1.${playerId}.${deviceId}.${expRaw}.${nonce}`, signature))) return null;
  const exp = Number(expRaw);
  if (!(exp > now)) return null;
  return { playerId, deviceId, exp, nonce };
}

// The ticket offered with a socket: the header must be exactly `sd-live, <ticket>`.
export function ticketOf(request) {
  const header = request.headers.get('Sec-WebSocket-Protocol') || '';
  const offered = header.split(',').map((part) => part.trim()).filter(Boolean);
  return offered.length === 2 && offered[0] === LIVE_PROTOCOL ? offered[1] : null;
}

export function isUpgrade(request) {
  const upgrade = request.headers.get('Upgrade');
  return Boolean(upgrade) && upgrade.toLowerCase() === 'websocket';
}

// POST /api/v1/live/ticket -> { mode, ticket, expiresAt, renewS, leaseS }, or { mode } alone when
// the socket is switched off.
export async function liveTicketRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  if (auth.device.banned) return jsonError('banned', 403, request);
  if (!(await allow(env.RL_LIVE, auth.device.id))) return jsonError('rate_limited', 429, request);
  const { mode, leaseS, renewS } = liveSettings(env);
  let body = { mode };
  if (mode === 'ws') {
    if (!env.TOKEN_SECRET) {
      console.error('live/ticket: TOKEN_SECRET is not configured');
      return jsonError('server_error', 500, request);
    }
    const expiresAt = now + TICKET_TTL_MS;
    const ticket = await signLiveTicket(env.TOKEN_SECRET, {
      playerId: auth.device.player_id, deviceId: auth.device.id, exp: expiresAt, nonce: randomBase64Url(16),
    });
    body = { mode, ticket, expiresAt, renewS, leaseS };
  }
  // A credential: no cache may keep it.
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(request) },
  });
}

// GET /api/v1/live/ws. Every refusal is a plain JSON answer and never an upgrade, so a wrong or
// missing ticket does not reach the Durable Object.
export async function liveSocketRoute(request, env, now = nowMs(env)) {
  if (liveSettings(env).mode !== 'ws') return jsonError('live_off', 503, request);
  if (!isUpgrade(request)) return jsonError('upgrade_required', 426, request);
  // A credential must never be in a URL, so a query string is refused outright.
  if (new URL(request.url).search) return jsonError('no_query', 400, request);
  const claims = await verifyLiveTicket(env.TOKEN_SECRET, ticketOf(request), now);
  if (!claims) return jsonError('bad_ticket', 401, request);
  try {
    return await env.HUB.get(env.HUB.idFromName(claims.playerId)).fetch(request);
  } catch (error) {
    // The hub could not be reached (the Durable Object allowance is used up, or it failed). The
    // client backs off and uses fallback polling. Only the kind of error is logged, never the request.
    console.error('live/ws: hub refused the socket:', (error && error.name) || 'error');
    return jsonError('live_unavailable', 503, request);
  }
}
