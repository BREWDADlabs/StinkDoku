import { env, SELF } from 'cloudflare:test';
import { createDevice } from '../../src/worker/auth.js';
import { fire, openRoom, roomState, settled } from './challenge-room-kit.js';

// Shared setup for the room tests of the break-fixes work. Not a test file itself.
export const BASE = 'https://example.com/api/v1';
let counter = 0;
export const mkDevice = (label = 'Room Kit') => createDevice(env, `${label} ${++counter}`);

// A room made through the real route (own client address each time, so the room limit never gets in the way).
export async function newRoom() {
  const res = await SELF.fetch(`${BASE}/h2h/rooms`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.77.${Math.floor(counter / 250)}.${(++counter % 250) + 1}` }, body: '{}',
  });
  return (await res.json()).roomCode;
}

export async function seat(code, device) {
  const socket = await openRoom(code);
  socket.hello(device);
  await socket.waitFor('welcome');
  await settled(code);
  return socket;
}

export async function twoPlayers() {
  const code = await newRoom();
  const a = await mkDevice();
  const b = await mkDevice();
  const sa = await seat(code, a);
  const sb = await seat(code, b);
  return { code, a, b, sa, sb };
}

export async function toPlaying(ctx) {
  ctx.sa.say({ type: 'ready' });
  ctx.sb.say({ type: 'ready' });
  await ctx.sa.waitFor('countdown');
  await ctx.sb.waitFor('countdown');
  await fire(ctx.code, 'start');
  await ctx.sa.waitFor('start');
  await ctx.sb.waitFor('start');
}

export { roomState };
export const matchRows = (code) => env.DB.prepare('select winner, reason, p1_ms, p2_ms, started_at from h2h_matches where room_code = ?')
  .bind(code).all().then((r) => r.results);
