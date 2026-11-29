import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { LIVE_PROTOCOL, signLiveTicket } from '../../src/worker/live.js';
import { randomBase64Url } from '../../src/worker/token.js';

// Shared setup for the Friends Live socket tests. Players come from invite-kit.js; every
// socket goes through the real Worker route to the real PlayerHub.
export const WS_URL = 'https://example.com/api/v1/live/ws';
export const QUOTA_TEXT = "D1_ERROR: Your account has exceeded D1's free tier daily row write limit.";

// A signed ticket for a device, made directly so a test is not held to six tickets a minute.
export function ticketFor(device, { exp = Date.now() + 30_000, nonce = randomBase64Url(16), secret = env.TOKEN_SECRET } = {}) {
  return signLiveTicket(secret, { playerId: device.playerId, deviceId: device.deviceId, exp, nonce });
}

export function upgrade(ticket, url = WS_URL) {
  return new Request(url, { headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `${LIVE_PROTOCOL}, ${ticket}` } });
}

export async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// Opens a live socket for a device. `frames` collects what the hub sends; `closed()` is the close event once it came.
export async function connect(device, ticket) {
  const used = ticket || (await ticketFor(device));
  const res = await SELF.fetch(upgrade(used));
  if (res.status !== 101) return { res, status: res.status, ticket: used };
  const ws = res.webSocket;
  const frames = [];
  let closeEvent = null;
  ws.addEventListener('message', (event) => { frames.push(event.data === 'pong' ? 'pong' : JSON.parse(event.data)); });
  ws.addEventListener('close', (event) => { closeEvent = { code: event.code, reason: event.reason }; });
  ws.accept();
  const socket = {
    res, status: 101, ws, frames, ticket: used,
    closed: () => closeEvent,
    ofType: (type) => frames.filter((frame) => frame && frame.type === type),
    waitFor: (type, count = 1) => until(() => (socket.ofType(type).length >= count ? socket.ofType(type) : null)),
    waitClosed: () => until(() => closeEvent),
  };
  await socket.waitFor('hello');
  socket.hello = socket.ofType('hello')[0];
  return socket;
}

export const hubOf = (player) => env.HUB.get(env.HUB.idFromName(player.playerId));
export const inHub = (player, run) => runInDurableObject(hubOf(player), run);
export const socketCount = (player) => inHub(player, (hub) => hub.live().length);
// Waits until the hub has finished the work it has queued.
export const idle = (player) => inHub(player, async (hub) => { await hub.tail; });

export async function leaseOf(player) {
  const row = await env.DB.prepare('select lease_until from presence where player_id = ?').bind(player.playerId).first();
  return row ? row.lease_until : null;
}

// Closes a socket from the client side and waits until the hub has dealt with it.
export async function hangUp(player, socket, left = 0) {
  socket.ws.close(1000, 'bye');
  await until(async () => (await socketCount(player)) === left);
  await idle(player);
}

// Records the text of every D1 statement prepared anywhere in the isolate (the Worker and every
// Durable Object share the binding's class), until `restore()`.
export function spyD1() {
  const proto = Object.getPrototypeOf(env.DB);
  const real = proto.prepare;
  const sql = [];
  proto.prepare = function prepare(text) {
    sql.push(String(text).replace(/\s+/g, ' ').trim());
    return real.call(this, text);
  };
  return { sql, restore: () => { proto.prepare = real; }, matching: (pattern) => sql.filter((text) => pattern.test(text)) };
}

// A D1 binding whose statements matching `pattern` fail with Cloudflare's daily limit text.
export function brokenD1(db, pattern, message = QUOTA_TEXT) {
  const fail = async () => { throw new Error(message); };
  const broken = { bind: () => broken, first: fail, run: fail, all: fail, raw: fail };
  return {
    prepare: (sql) => (pattern.test(sql) ? broken : db.prepare(sql)),
    batch: (statements) => (statements.includes(broken) ? fail() : db.batch(statements)),
  };
}

// Swaps the D1 binding inside one player's hub; answers a function that puts it back.
export async function breakHubD1(player, pattern) {
  let original;
  await inHub(player, (hub) => { original = hub.env; hub.env = { ...hub.env, DB: brokenD1(hub.env.DB, pattern) }; });
  return () => inHub(player, (hub) => { hub.env = original; });
}
