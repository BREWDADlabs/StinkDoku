// The Friends Live sessions of tools/budget/measure.mjs. Each one sends what the client sends
// (app/src/platform/liveClient.ts, app/src/game/live/inviteFlow.ts, app/src/game/h2h/session.ts) through the real
// routes: a ticket, the live socket with the ticket as its second subprotocol, the invitation routes, and the room
// socket whose hello says `auto`.
import { countSolutions } from '../../src/shared/puzzle.js';
import { API, WS, openSocket, request, sleep } from './lib.mjs';
import { playToWin } from './sessions.mjs';

const auth = (player) => ({ Authorization: `Device ${player.deviceId}.${player.deviceKey}` });

/** POST /live/ticket without pacing and without throwing: `{ status, body }`. */
export async function askTicket(player) {
  const res = await fetch(`${API}/live/ticket`, { method: 'POST', headers: auth(player) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/**
 * The live socket for a ticket. Resolves with the socket once `hello` arrived; rejects with `refused` set when the
 * handshake was refused or the socket closed first. `pong` (plain text) is counted, every other frame is queued.
 */
export function openLive(ticket) {
  const ws = new WebSocket(`${WS}/api/v1/live/ws`, ['sd-live', ticket]);
  const queue = [];
  const waiters = [];
  const live = { pongs: 0, closed: null, hello: null };
  ws.addEventListener('message', (event) => {
    if (event.data === 'pong') return void (live.pongs += 1);
    const frame = JSON.parse(event.data);
    const at = waiters.findIndex((w) => w.type === frame.type);
    if (at >= 0) waiters.splice(at, 1)[0].resolve(frame);
    else queue.push(frame);
  });
  live.next = (type, timeoutMs = 15_000) => {
    const at = queue.findIndex((frame) => frame.type === type);
    if (at >= 0) return Promise.resolve(queue.splice(at, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${type}" frame on the live socket within ${timeoutMs} ms`)), timeoutMs);
      waiters.push({ type, resolve: (frame) => (clearTimeout(timer), resolve(frame)) });
    });
  };
  live.sendText = (text) => ws.send(text);
  live.close = () => ws.close(1000, 'done');
  live.protocol = () => ws.protocol;
  return new Promise((resolve, reject) => {
    ws.addEventListener('close', (event) => {
      live.closed = event.code;
      if (!live.hello) reject(Object.assign(new Error(`the live socket closed (${event.code}) before hello`), { refused: `socket ${event.code}` }));
    });
    live.next('hello', 20_000).then((hello) => ((live.hello = hello), resolve(live)), (error) => reject(Object.assign(error, { refused: 'no hello' })));
  });
}

/** A connection as the client makes it: a ticket, the socket, and the first frame. */
export async function liveConnect(player) {
  const { status, body } = await askTicket(player);
  if (status !== 200 || !body || body.mode !== 'ws') throw Object.assign(new Error(`the ticket route answered ${status}`), { refused: `ticket ${status}` });
  const live = await openLive(body.ticket);
  if (live.protocol() !== 'sd-live') throw new Error(`the live socket answered protocol "${live.protocol()}"`);
  return live;
}

/** `renew`. The hub sends no answer; the pause lets it finish its two statements. */
export async function liveRenew(live) {
  live.sendText(JSON.stringify({ type: 'renew' }));
  await sleep(700);
}

/** The keep-alive: answered by the runtime, the hub is not woken. */
export async function livePing(live) {
  const before = live.pongs;
  live.sendText('ping');
  for (let i = 0; i < 50 && live.pongs === before; i += 1) await sleep(50);
  if (live.pongs === before) throw new Error('no pong');
}

export async function liveClose(live) {
  live.close();
  await sleep(700);
}

/** Joins a challenge room the way the client does: `hello` with `auto: true`, so the room starts by itself. */
async function joinAuto(roomCode, player) {
  const socket = openSocket(`/h2h/rooms/${roomCode}/ws`);
  await socket.opened;
  socket.send({ type: 'hello', deviceId: player.deviceId, deviceKey: player.deviceKey, nickname: player.nickname, auto: true });
  await socket.next('welcome');
  return socket;
}

/** A sends the challenge and opens the room; B's app gets it on its live socket and puts the pop-up on screen. */
async function sendAndShow(a, b, friendId, liveB) {
  const { roomCode } = await request('POST', '/h2h/challenge', { player: a, body: { friendId, n: 6 } });
  const roomA = await joinAuto(roomCode, a);
  const pushed = await liveB.next('invite');
  if (pushed.invite.roomCode !== roomCode) throw new Error('the pushed invitation is for another room');
  await request('POST', `/friends/challenges/${roomCode}/shown`, { player: b });
  return { roomCode, roomA };
}

/**
 * A whole friend challenge with both players on the live socket: sent, shown, accepted, the room starts by itself,
 * and the match is played to a win like the room-code match (same marks and pings). Both live sockets stay open.
 */
export async function challengeToWin(a, b, friendId, liveA, liveB) {
  const { roomCode, roomA } = await sendAndShow(a, b, friendId, liveB);
  await request('POST', `/friends/challenges/${roomCode}/accept`, { player: b });
  const status = await liveA.next('invite_status');
  if (status.status !== 'accepted') throw new Error(`the challenger was told "${status.status}", not accepted`);
  await liveB.next('invite_gone');
  const roomB = await joinAuto(roomCode, b);
  const countdown = await roomA.next('countdown'); // no `ready` was sent: the room started by itself
  await Promise.all([roomA.next('start'), roomB.next('start')]);
  const played = await playToWin(roomA, roomB, countdown.n, countSolutions(countdown.n, countdown.regions).first);
  return { roomCode, ...played };
}

/** B says "Not now". B is hidden, so A is told nothing and later calls the challenge off, which ends the room. */
export async function challengeDeclined(a, b, friendId, liveB) {
  const { roomCode, roomA } = await sendAndShow(a, b, friendId, liveB);
  await request('POST', `/friends/challenges/${roomCode}/decline`, { player: b });
  await liveB.next('invite_gone');
  await request('DELETE', `/h2h/challenge/${roomCode}`, { player: a });
  await roomA.next('game_over');
  roomA.close();
  return roomCode;
}

/** A calls the challenge off while B's pop-up is open. */
export async function challengeCanceled(a, b, friendId, liveB) {
  const { roomCode, roomA } = await sendAndShow(a, b, friendId, liveB);
  await request('DELETE', `/h2h/challenge/${roomCode}`, { player: a });
  const gone = await liveB.next('invite_gone');
  if (gone.state !== 'canceled') throw new Error(`the pop-up was closed with "${gone.state}", not canceled`);
  await roomA.next('game_over');
  roomA.close();
  return roomCode;
}

/** How many `friend` frames about `subjectId` each of these sockets got, read after a short wait. */
export async function friendFrames(sockets, subjectId, state) {
  const frames = await Promise.all(sockets.map((live) => live.next('friend', 5000)));
  for (const frame of frames) if (frame.id !== subjectId || frame.state !== state) throw new Error(`a friend was told ${JSON.stringify(frame)}, expected ${state}`);
  return frames.length;
}
