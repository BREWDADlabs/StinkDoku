import { env, SELF } from 'cloudflare:test';
import { createDevice, randomDeviceKey, sha256Hex } from '../../src/worker/auth.js';
import { createRoom } from '../../src/worker/rooms.js';
import { hubSeam } from '../../src/worker/notify.js';

// Shared setup for the friend invitation tests. Players are made straight in D1 so a test never
// trips the per-IP registration limit; every request still goes through the real Worker.
export const BASE = 'https://example.com/api/v1';
export const FAR = 600_000; // comfortably inside, or past, an invitation's life

let serial = 0;
export async function newPlayer() {
  serial += 1;
  return createDevice(env, `Invite Tester ${serial}`);
}

// Another device of the same player: the same actor to the state machine.
export async function secondDevice(player) {
  const device = { deviceId: crypto.randomUUID(), deviceKey: randomDeviceKey(), playerId: player.playerId, nickname: player.nickname };
  await env.DB.prepare('insert into devices (id, key_hash, player_id, created_at, last_seen_at) values (?, ?, ?, 1, 1)')
    .bind(device.deviceId, await sha256Hex(device.deviceKey), player.playerId)
    .run();
  return device;
}

export async function befriend(a, b) {
  await env.DB.batch([
    env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(a.playerId, b.playerId),
    env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(b.playerId, a.playerId),
  ]);
}

// Two friends: `challenger` sends, `recipient` receives.
export async function pair() {
  const [challenger, recipient] = [await newPlayer(), await newPlayer()];
  await befriend(challenger, recipient);
  return { challenger, recipient };
}

export async function setSwitches(player, { showOnline, allowChallenges }) {
  const res = await call(player, 'PUT', '/device/privacy', { showOnline, allowChallenges });
  if (res.status !== 200) throw new Error(`privacy ${res.status}`);
}

// Stores an invitation directly in a given state, with a real room in its lobby behind it.
export async function storeInvite({ challenger, recipient, state = 'pending', resolvedBy = null, expired = false, n = 6 }) {
  const code = await createRoom(env, n);
  const now = Date.now();
  await env.DB.prepare(
    'insert into h2h_invites (room_code, from_id, to_id, n, created_at, expires_at, consumed_at, state, resolved_by, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(code, challenger.playerId, recipient.playerId, n, now - 1000, expired ? now - 1000 : now + FAR / 2, state === 'accepted' ? now : null, state, resolvedBy, now)
    .run();
  return code;
}

export const inviteRow = (code) => env.DB.prepare('select * from h2h_invites where room_code = ?').bind(code).first();

export async function call(device, method, path, body) {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(device ? { Authorization: `Device ${device.deviceId}.${device.deviceKey}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null };
}

const ROUTES = {
  accept: (code) => ['POST', `/friends/challenges/${code}/accept`],
  decline: (code) => ['POST', `/friends/challenges/${code}/decline`],
  defer: (code) => ['POST', `/friends/challenges/${code}/defer`],
  shown: (code) => ['POST', `/friends/challenges/${code}/shown`],
  cancel: (code) => ['DELETE', `/h2h/challenge/${code}`],
};

// Sends one state machine event as `device`.
export function send(device, event, code) {
  const [method, path] = ROUTES[event](code);
  return call(device, method, path);
}

export const challenge = (device, friend, n) => call(device, 'POST', '/h2h/challenge', n === undefined ? { friendId: friend.playerId } : { friendId: friend.playerId, n });
export const listOf = (device) => call(device, 'GET', '/friends/challenges');

// Records what the routes hand to the hub seam while `run` is going, then puts the seam back.
export async function recordPushes(run) {
  const pushes = [];
  const original = hubSeam.deliver;
  hubSeam.deliver = async (_env, playerId, message) => { pushes.push({ to: playerId, ...message }); };
  try {
    await run(pushes);
    // The pushes run after the response; give the queued work a turn.
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  } finally {
    hubSeam.deliver = original;
  }
  return pushes;
}
