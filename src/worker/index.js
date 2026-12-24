import { json, jsonError, handleOptions, readJson } from './util.js';
import { createDevice, requireDevice } from './auth.js';
import { generateNickname, nicknameOptions, validateNickname } from './nickname.js';
import { dailySubmitAfterLink } from './daily-link.js';
import { publicAllow } from './public-limits.js';
import { dailyStartWithResume, dailyTodayWithDate } from './daily-resume.js';
import { liveStreak } from './streak.js';
import { leaderboardRoute } from './leaderboard.js';
import { allow, ipKey, registerKey, registerLimiter, roomLimiter } from './ratelimit.js';
import { ROOM_CODE_RE, createRoom } from './rooms.js';
import { h2hRecord, h2hStatsRoute } from './h2h.js';
import { acceptRequestRoute, addFriendRoute, declineRequestRoute, friendsListRoute, purgeOldDeclines, removeFriendRoute, rotateFriendCodeRoute } from './friends.js';
import { syncPlatformRoute } from './platforms.js';
import { purgeStaleInvites } from './invites.js';
import { purgeOldClaims } from './gamecenter.js';
import { cancelChallengeRoute, challengesRoute, createChallengeRoute, dismissChallengeRoute, inviteActionRoute } from './challenges.js';
import { adminNicknameResetRoute } from './admin.js';
import { claimPlatformRoute } from './identity.js';
import { createLinkCodeRoute, joinLinkCodeRoute, linkDevicesRoute, purgeStaleLinkCodes, unlinkDeviceRoute } from './link.js';
import { deleteProgressRoute, getProgressRoute, putProgressRoute } from './progress.js';
import { handleSceneRequest } from './scene-upload.js';
import { androidTesterConfigRoute, androidTesterSignupRoute, testerPageRedirect } from './android-tester.js';
import { PlayerHub as PlayerHubBase } from './hub.js';
import { liveSocketRoute, liveTicketRoute } from './live.js';
import { tellHub } from './notify.js';
import { putPrivacyRoute } from './privacy.js';
import { readPrivacy } from './visibility.js';
import { MatchRoom as MatchRoomBase } from './room.js';
import { Matchmaker as MatchmakerBase } from './matchmaker.js';
import { budgetRoute, traceEnv, traced } from './budget.js';
import { devClockRoute } from './dev-clock.js';
import { testerCheckRoute } from './tester-gate.js';

// Durable Object classes must be exported from the Worker entry point.
// traced() changes nothing unless the dev-only BUDGET_TRACE switch is on (src/worker/budget.js); `rpc` names the
// methods other code calls on the object's stub.
export const MatchRoom = traced(MatchRoomBase, { name: 'MatchRoom', rpc: ['init', 'info', 'rekeyPlayer', 'endForPlayer', 'guestAccepted', 'endLobbyForHost'], holdMsOnAccept: 10_000 });
export const Matchmaker = traced(MatchmakerBase, { name: 'Matchmaker', rpc: ['dropPlayer'], holdMsOnAccept: 10_000 });
export const PlayerHub = traced(PlayerHubBase, { name: 'PlayerHub', rpc: ['push', 'friendChanged', 'closeAll', 'purge', 'dropDevice', 'reconnect'] });

// API Worker for StinkDoku.
// `/api/*`, `/scene-upload`, `/scenes/*` and the old tester page paths
// (`/android-tester*`, `/tester*`, 301 to stinkdoku.com/beta/) are handled here
// (`run_worker_first` in wrangler.toml). Everything else is served straight
// from the static assets of the built client (`app/dist`).
export default {
  // Error boundary. An unexpected failure (a D1 outage, a bug) would otherwise become the
  // platform's bare error page: no JSON and no CORS headers, so the native apps cannot
  // read it and tell the player there is no internet. The failure is logged with its
  // route; its text is never sent to the client.
  async fetch(request, env, ctx) {
    try {
      return await route(request, traceEnv(request, env), ctx);
    } catch (error) {
      const url = new URL(request.url);
      console.error(`unhandled ${request.method} ${url.pathname}:`, (error && error.stack) || error);
      if (!url.pathname.startsWith('/api/')) throw error;
      return jsonError('server_error', 500, request);
    }
  },

  // Cron Trigger (wrangler.toml): old invitation rows are deleted on a timer, not only when the
  // next challenge is stored. The same statement as the delete-on-write, so retention is one rule.
  // Game Center signatures whose window is over, declines past their memory window and used or expired link codes are
  // forgotten in the same run.
  async scheduled(controller, env) {
    await purgeStaleInvites(env);
    await purgeOldClaims(env);
    await purgeOldDeclines(env);
    await purgeStaleLinkCodes(env, Date.now());
  },
};

/** Where a missing page sends the player: the site's own "page not found" page (a small dragon game). */
const MISSING_PAGE_URL = 'https://stinkdoku.com/404';

/**
 * A file from the built app, or, for a page that does not exist, a redirect to the site's "page not found" page. Only
 * a page path (a GET or HEAD with no file extension) is redirected: a missing script, style or picture keeps its plain
 * 404, so a broken file is never answered with a page. Without this the static-file host answered a missing page with
 * an empty 404 and no content type, which some browsers saved as a file.
 */
async function assetOrMissingPage(request, env) {
  const response = await env.ASSETS.fetch(request);
  if (response.status !== 404 || (request.method !== 'GET' && request.method !== 'HEAD')) return response;
  const last = new URL(request.url).pathname.split('/').pop() ?? '';
  if (last.includes('.')) return response;
  return new Response(null, { status: 302, headers: { Location: MISSING_PAGE_URL, 'Cache-Control': 'no-store' } });
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return handleOptions(request);
  // The tester page is stinkdoku.com/beta/ (play.stinkdoku.com is the live game only).
  const testerRedirect = testerPageRedirect(request);
  if (testerRedirect) return testerRedirect;
  const sceneResponse = await handleSceneRequest(request, env);
  if (sceneResponse) return sceneResponse;
  if (!url.pathname.startsWith('/api/')) return assetOrMissingPage(request, env);

  // Normalize away a trailing slash so `/api/v1/device/` == `/api/v1/device`.
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;

  if (path === '/api/v1/health' && method === 'GET') {
    return json({ ok: true, engine: 1 }, 200, request);
  }

  // ---- Android tester sign-up API (switched off in wrangler.toml; see android-tester.js) ----
  if (path === '/api/v1/android-tester/config' && method === 'GET') return androidTesterConfigRoute(request, env);
  if (path === '/api/v1/android-tester' && method === 'POST') return androidTesterSignupRoute(request, env);

  // ---- Hidden tester menu: is this today's code? (src/worker/tester-gate.js) ----
  if (path === '/api/v1/tester/check' && method === 'POST') return testerCheckRoute(request, env);

  if (path === '/api/v1/nicknames/options' && method === 'GET') {
    return json({ options: nicknameOptions(6), customAllowed: allowCustom(env) }, 200, request);
  }

  if (path === '/api/v1/device' && method === 'POST') return createDeviceRoute(request, env);
  if (path === '/api/v1/device' && method === 'GET') return getDeviceRoute(request, env);
  if (path === '/api/v1/device' && method === 'DELETE') return deleteDeviceRoute(request, env);
  if (path === '/api/v1/device/nickname' && method === 'PUT') return putNicknameRoute(request, env);
  if (path === '/api/v1/device/privacy' && method === 'PUT') return putPrivacyRoute(request, env, ctx);

  if (path === '/api/v1/daily/today' && method === 'GET') {
    if (!(await publicAllow(env, 'daily-today', request))) return jsonError('rate_limited', 429, request);
    return dailyTodayWithDate(request, env);
  }
  if (path === '/api/v1/daily/start' && method === 'POST') return dailyStartWithResume(request, env);
  if (path === '/api/v1/daily/submit' && method === 'POST') return dailySubmitAfterLink(request, env);
  if (path === '/api/v1/daily/leaderboard' && method === 'GET') {
    if (!(await publicAllow(env, 'daily-board', request))) return jsonError('rate_limited', 429, request);
    return leaderboardRoute(request, env);
  }

  if (path === '/api/v1/h2h/rooms' && method === 'POST') return createRoomRoute(request, env);
  if (path === '/api/v1/h2h/stats' && method === 'GET') return h2hStatsRoute(request, env);
  if (path === '/api/v1/h2h/quickmatch/ws' && method === 'GET') return quickMatchRoute(request, env);
  const roomMatch = /^\/api\/v1\/h2h\/rooms\/([A-Z0-9]+)\/ws$/.exec(path);
  if (roomMatch && method === 'GET') return roomWebSocketRoute(request, env, roomMatch[1]);

  // ---- Friends Live socket (docs/FRIENDS_PROTOCOL.md sections 3.1 and 3.2) ----
  if (path === '/api/v1/live/ticket' && method === 'POST') return liveTicketRoute(request, env);
  if (path === '/api/v1/live/ws' && method === 'GET') return liveSocketRoute(request, env);

  // ---- Friends, friend codes, challenges, optional platform identity ----
  // Exact paths are matched before the /friends/:id pattern on purpose. The id
  // pattern is deliberately permissive so a malformed id gets a clear 400 from the
  // route instead of a generic 404.
  if (path === '/api/v1/nicknames/random' && method === 'GET') {
    return json({ nickname: generateNickname() }, 200, request);
  }
  if (path === '/api/v1/friends' && method === 'GET') return friendsListRoute(request, env);
  if (path === '/api/v1/friends' && method === 'POST') return addFriendRoute(request, env);
  if (path === '/api/v1/friends/code/rotate' && method === 'POST') return rotateFriendCodeRoute(request, env);
  if (path === '/api/v1/friends/platform' && method === 'POST') return syncPlatformRoute(request, env);
  if (path === '/api/v1/friends/challenges' && method === 'GET') return challengesRoute(request, env);
  if (path === '/api/v1/h2h/challenge' && method === 'POST') return createChallengeRoute(request, env, ctx);
  if (path === '/api/v1/admin/nicknames/reset' && method === 'POST') return adminNicknameResetRoute(request, env);

  const challengeMatch = /^\/api\/v1\/friends\/challenges\/([A-Za-z0-9]+)$/.exec(path);
  if (challengeMatch && method === 'DELETE') return dismissChallengeRoute(request, env, ctx, challengeMatch[1]);
  // The invitation state machine (FRIENDS_PROTOCOL.md section 4). `ctx` is passed so hub pushes run after the response.
  const inviteMatch = /^\/api\/v1\/friends\/challenges\/([A-Za-z0-9]+)\/(accept|decline|defer|shown)$/.exec(path);
  if (inviteMatch && method === 'POST') return inviteActionRoute(request, env, ctx, inviteMatch[1], inviteMatch[2]);
  const cancelMatch = /^\/api\/v1\/h2h\/challenge\/([A-Za-z0-9]+)$/.exec(path);
  if (cancelMatch && method === 'DELETE') return cancelChallengeRoute(request, env, ctx, cancelMatch[1]);

  const requestMatch = /^\/api\/v1\/friends\/requests\/([^/]+)\/(accept|decline)$/.exec(path);
  if (requestMatch && method === 'POST') {
    return requestMatch[2] === 'accept' ? acceptRequestRoute(request, env, requestMatch[1]) : declineRequestRoute(request, env, requestMatch[1]);
  }

  const friendMatch = /^\/api\/v1\/friends\/([^/]+)$/.exec(path);
  if (friendMatch && method === 'DELETE') return removeFriendRoute(request, env, ctx, friendMatch[1]);

  // ---- Cross-device linking + campaign progress ----
  if (path === '/api/v1/link/code' && method === 'POST') return createLinkCodeRoute(request, env);
  if (path === '/api/v1/link/join' && method === 'POST') return joinLinkCodeRoute(request, env);
  if (path === '/api/v1/link/platform' && method === 'POST') return claimPlatformRoute(request, env);
  if (path === '/api/v1/link/devices' && method === 'GET') return linkDevicesRoute(request, env);
  if (path === '/api/v1/progress' && method === 'GET') return getProgressRoute(request, env);
  if (path === '/api/v1/progress' && method === 'PUT') return putProgressRoute(request, env);
  if (path === '/api/v1/progress' && method === 'DELETE') return deleteProgressRoute(request, env);

  const deviceMatch = /^\/api\/v1\/link\/devices\/([^/]+)$/.exec(path);
  if (deviceMatch && method === 'DELETE') return unlinkDeviceRoute(request, env, deviceMatch[1]);

  // Dev only: the resource counters (null, so 404, unless BUDGET_TRACE is on) and the test clock (null unless
  // ALLOW_TEST_CLOCK is on). Neither switch is ever set in wrangler.toml.
  return budgetRoute(request, env) || (await devClockRoute(request, env)) || jsonError('not_found', 404, request);
}

function allowCustom(env) {
  return env.ALLOW_CUSTOM_NICKNAMES === 'true';
}

async function createDeviceRoute(request, env) {
  // Registering is the only unauthenticated write, so it is limited per client IP.
  const ip = ipKey(request.headers.get('cf-connecting-ip'));
  if (!(await allow(registerLimiter(env), registerKey(env, ip)))) return jsonError('rate_limited', 429, request);
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const requested = parsed.body ? parsed.body.nickname : undefined;
  const platformRaw = parsed.body ? parsed.body.platform : undefined;
  const platform = ['ios', 'android', 'web'].includes(platformRaw) ? platformRaw : null;
  const nickname = requested == null ? generateNickname() : requested;
  const check = validateNickname(nickname, { allowCustom: allowCustom(env) });
  if (!check.ok) return jsonError('bad_nickname', 400, request);
  const device = await createDevice(env, check.nickname, Date.now(), platform);
  return json({ deviceId: device.deviceId, deviceKey: device.deviceKey, nickname: device.nickname }, 200, request);
}

async function getDeviceRoute(request, env) {
  const auth = await requireDevice(request, env);
  if (auth.response) return auth.response;
  const device = auth.device;
  const played = await env.DB.prepare('select count(*) as c from daily_results where player_id = ?')
    .bind(device.player_id)
    .first();
  const h2h = await h2hRecord(env, device.player_id);
  // The two privacy switches (docs/FRIENDS_PROTOCOL.md section 3.3). Older clients ignore them.
  const privacy = await readPrivacy(env, device.player_id);
  return json({
    deviceId: device.id,
    nickname: device.nickname,
    // The streak as it stands today: 0 once a day has been missed (the stored number waits for the next race).
    streak: liveStreak(device.streak, device.last_daily, new Date().toISOString().slice(0, 10)),
    bestStreak: device.best_streak,
    dailyPlayed: played ? played.c : 0,
    h2h,
    showOnline: privacy.showOnline,
    allowChallenges: privacy.allowChallenges,
  }, 200, request);
}

async function putNicknameRoute(request, env) {
  const auth = await requireDevice(request, env);
  if (auth.response) return auth.response;
  // A banned player keeps the name a moderator gave them.
  if (auth.device.banned) return jsonError('banned', 403, request);
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};
  // Only an assigned name is taken, whatever the request says it is (an older app may send source "gamecenter"):
  // no text a player typed or brought from elsewhere reaches other players.
  const check = validateNickname(body.nickname, { allowCustom: allowCustom(env) });
  if (!check.ok) return jsonError('bad_nickname', 400, request);
  await env.DB.prepare('update players set nickname = ? where id = ?').bind(check.nickname, auth.device.player_id).run();
  return json({ nickname: check.nickname }, 200, request);
}

// DELETE /api/v1/device ("Delete my data") — removes the whole PLAYER identity,
// i.e. every linked device and all of its data.
// h2h_matches has no foreign key, so the player id (and any device id that rows
// from before players existed might hold) is anonymized explicitly first; the
// shared match row must survive so the opponent keeps their record.
async function deleteDeviceRoute(request, env) {
  const auth = await requireDevice(request, env);
  if (auth.response) return auth.response;
  const device = auth.device;
  const playerId = device.player_id;
  if (!(await allow(env.RL_DELETE, device.id))) return jsonError('rate_limited', 429, request);

  // End any live match rooms this player is in. The room writes its own
  // h2h_matches row, which the anonymization below then scrubs.
  const rooms = await env.DB.prepare('select room_code from active_rooms where player_id = ?').bind(playerId).all();
  for (const row of (rooms.results || [])) {
    try {
      await env.ROOM.get(env.ROOM.idFromName(row.room_code)).endForPlayer(playerId);
    } catch {
      // room already gone — ignore
    }
  }

  // Every live socket of the player closes (4001) and friends who could see them are told.
  await tellHub(env, null, playerId, 'closeAll');

  const devices = await env.DB.prepare('select id from devices where player_id = ?').bind(playerId).all();
  const ids = [playerId, ...(devices.results || []).map((row) => row.id)];

  const statements = [];
  for (const id of ids) {
    statements.push(
      env.DB.prepare("update h2h_matches set p1 = 'deleted' where p1 = ?").bind(id),
      env.DB.prepare("update h2h_matches set p2 = 'deleted' where p2 = ?").bind(id),
      env.DB.prepare("update h2h_matches set winner = 'deleted' where winner = ?").bind(id),
    );
  }
  // Deleting the player cascades to its devices and every row keyed by them
  // (device_platforms, friends, daily_starts, daily_results, h2h_invites,
  // link_codes, active_rooms).
  statements.push(env.DB.prepare('delete from players where id = ?').bind(playerId));
  await env.DB.batch(statements);
  // Only now that the rows are gone: the hub forgets what it stored (a failed delete leaves a working hub for a live device).
  await tellHub(env, null, playerId, 'purge');
  return json({ deleted: true }, 200, request);
}

// ---- Head-to-head rooms ----

// POST /api/v1/h2h/rooms — create + initialise a room.
async function createRoomRoute(request, env) {
  // Creating a room needs no sign-in, and each one is a Durable Object that lives for
  // at least ten minutes, so creation is limited per client IP (10 a minute).
  // A request without the client address (not through Cloudflare) shares the key `unknown`, so it is limited too.
  if (!(await allow(roomLimiter(env), `room:${ipKey(request.headers.get('cf-connecting-ip'))}`))) return jsonError('rate_limited', 429, request);
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const requested = parsed.body ? parsed.body.n : undefined;
  const n = [5, 6, 7, 8, 9].includes(requested) ? requested : 6;
  try {
    const roomCode = await createRoom(env, n);
    return json({ roomCode }, 200, request);
  } catch {
    return jsonError('room_error', 500, request);
  }
}

// GET /api/v1/h2h/rooms/:code/ws — validate the code, then forward the upgrade.
async function roomWebSocketRoute(request, env, code) {
  if (!ROOM_CODE_RE.test(code)) return jsonError('no_room', 404, request);
  if (!(await publicAllow(env, 'room-ws', request))) return jsonError('rate_limited', 429, request);
  const stub = env.ROOM.get(env.ROOM.idFromName(code));
  const info = await stub.info();
  if (!info.initialized) return jsonError('no_room', 404, request);
  return stub.fetch(request);
}

// GET /api/v1/h2h/quickmatch/ws — queue into the global Matchmaker.
async function quickMatchRoute(request, env) {
  const stub = env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global'));
  return stub.fetch(request);
}

