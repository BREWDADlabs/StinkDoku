import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { BASE, challenge, pair, send } from './invite-kit.js';
import { until } from './live-kit.js';

// Shared setup for the challenge room tests (docs/FRIENDS_PROTOCOL.md section 7). Not a test file itself.
// Every socket goes through the real Worker route to the real MatchRoom.
export const roomOf = (code) => env.ROOM.get(env.ROOM.idFromName(code));
export const roomInfo = (code) => roomOf(code).info();
export const roomState = (code) => runInDurableObject(roomOf(code), (room) => room.ctx.storage.get('state'));
export const pause = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
// Waits until the room has finished the work it has queued.
export const settled = (code) => runInDurableObject(roomOf(code), async (room) => { await room.tail; });

export function upgradeRoom(code) {
  return SELF.fetch(`${BASE}/h2h/rooms/${code}/ws`, { headers: { Upgrade: 'websocket' } });
}

// Opens a room socket without saying hello. `frames` collects what the room sends.
export async function openRoom(code) {
  const res = await upgradeRoom(code);
  if (res.status !== 101) throw new Error(`upgrade failed: ${res.status}`);
  const ws = res.webSocket;
  const frames = [];
  let closeEvent = null;
  ws.addEventListener('message', (event) => { frames.push(JSON.parse(event.data)); });
  ws.addEventListener('close', (event) => { closeEvent = { code: event.code, reason: event.reason }; });
  ws.accept();
  const socket = {
    ws, frames,
    say: (message) => ws.send(JSON.stringify(message)),
    hello: (device, extra = {}) => socket.say({ type: 'hello', deviceId: device.deviceId, deviceKey: device.deviceKey, ...extra }),
    ofType: (type) => frames.filter((frame) => frame.type === type),
    last: (type) => socket.ofType(type).at(-1),
    waitFor: (type, count = 1) => until(() => (socket.ofType(type).length >= count ? socket.ofType(type) : null)),
    closed: () => closeEvent,
    waitClosed: () => until(() => closeEvent),
    hangUp: async () => { ws.close(1000, 'bye'); await pause(); await settled(code); },
  };
  return socket;
}

// Opens a socket and takes a seat. New clients say `auto: true`; `auto: false` is the v106 client,
// which sends no such key at all.
export async function join(code, device, { auto = true } = {}) {
  const socket = await openRoom(code);
  socket.hello(device, auto ? { auto: true } : {});
  await socket.waitFor('welcome');
  await settled(code);
  return socket;
}

// Moves one deadline of the room into the past and runs its alarm (alarms fire at once in tests).
export async function fire(code, key) {
  const stub = roomOf(code);
  await runInDurableObject(stub, async (room) => {
    const state = await room.ctx.storage.get('state');
    if (!state.deadlines || typeof state.deadlines[key] !== 'number') throw new Error(`no ${key} deadline`);
    state.deadlines[key] = Date.now() - 1;
    await room.ctx.storage.put('state', state);
  });
  await runDurableObjectAlarm(stub);
  await settled(code);
}

export function patchState(code, change) {
  return runInDurableObject(roomOf(code), async (room) => {
    const state = await room.ctx.storage.get('state');
    change(state);
    await room.ctx.storage.put('state', state);
  });
}

// Two friends and the room of a challenge from `host` to `guest`, made through the real route.
export async function challengeRoom() {
  const { challenger: host, recipient: guest } = await pair();
  const res = await challenge(host, guest);
  if (res.status !== 200) throw new Error(`challenge ${res.status}`);
  return { host, guest, code: res.body.roomCode };
}

// The same, with the invitation accepted and both players seated as new clients: the countdown is on.
export async function countingDown() {
  const room = await challengeRoom();
  const hostSocket = await join(room.code, room.host);
  if ((await send(room.guest, 'accept', room.code)).status !== 200) throw new Error('accept failed');
  const guestSocket = await join(room.code, room.guest);
  await hostSocket.waitFor('countdown');
  await guestSocket.waitFor('countdown');
  return { ...room, hostSocket, guestSocket };
}
