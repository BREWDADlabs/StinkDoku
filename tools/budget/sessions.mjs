// The scripted player sessions of tools/budget/measure.mjs. Each one sends exactly the requests the client
// sends for that action (app/src/platform/apiRoutes.ts, app/src/platform/h2hClient.ts, app/src/game/h2h/session.ts),
// through the real routes of src/worker/index.js, with plain fetch and WebSocket.
import { countSolutions } from '../../src/shared/puzzle.js';
import { openSocket, request, sleep } from './lib.mjs';

export const MARKS_PER_PLAYER = 60;
export const PINGS_PER_PLAYER = 12; // one every 15 s (h2hClient PING_MS) for a three-minute match
const SCENE_FILE = 'jungle-glade.webp'; // a picture shipped with the app

const today = () => new Date().toISOString().slice(0, 10);

export async function register(nickname) {
  const created = await request('POST', '/device', { body: { ...(nickname ? { nickname } : {}), platform: 'web' } });
  return { deviceId: created.deviceId, deviceKey: created.deviceKey, nickname: created.nickname };
}

/** What the web client asks for at every launch: the picture list, once bundled-relative and once from the origin. */
export async function sceneManifests() {
  await request('GET', '/scenes/manifest.json');
  await request('GET', '/scenes/manifest.json');
}

/** A new player opens the game and picks a name the first time something online is used. */
export async function firstLaunch() {
  await sceneManifests();
  const options = await request('GET', '/nicknames/options');
  return register(options.options[0]);
}

export async function changeNickname(player) {
  const { nickname } = await request('GET', '/nicknames/random');
  await request('PUT', '/device/nickname', { player, body: { nickname } });
}

/** A progress blob like the one a player with `levels` finished levels sends (app/src/core/progress.ts). */
function progressBlob(levels, games) {
  const done = Object.fromEntries(Array.from({ length: levels }, (_, i) => [String(i + 1), { stars: 3, seconds: 40 + i }]));
  return {
    v: 2, c: 3, r: null, unlocked: levels + 1, levels: done,
    stats: { games, stars: 3 * games, bestStreak: 2, totalTime: 60 * games, wins: games },
    settings: { sound: true, haptics: true, autoShade: true, patterns: false, theme: 'system' }, settingsUpdatedAt: 1, updatedAt: Date.now(),
  };
}

let seq = 0;
export const syncProgress = (player, levels = 30) => request('PUT', '/progress', { player, body: { progress: progressBlob(levels, 1), seq: ++seq } });

export async function returningLaunch(player) {
  await sceneManifests();
  await syncProgress(player);
}

/** A level or a daily practice board is won: the progress sync, and the win picture (network first on the web). */
export async function win(player, levels) {
  await syncProgress(player, levels);
  await request('GET', `/scenes/${SCENE_FILE}`);
}

/**
 * The Daily Race from Ready to the finish. The player takes 15.5 s: under 8 s the server refuses the result
 * (MIN_DAILY_MS) and under 15 s it flags it (SUSPICIOUS_DAILY_MS), and a flagged result is left off the leaderboard,
 * which would make the leaderboard rows below cheaper than a real racer's.
 */
export async function race(player) {
  const board = await request('GET', '/daily/today', { player });
  const start = await request('POST', '/daily/start', { player, body: { date: board.date } });
  await sleep(15_500);
  const dragons = countSolutions(board.n, board.regions).first;
  return request('POST', '/daily/submit', { player, body: { date: board.date, startToken: start.startToken, dragons, hints: 0, mistakes: 0 } });
}

export const leaderboard = (player, scope) => request('GET', `/daily/leaderboard?date=${today()}${scope === 'friends' ? '&scope=friends' : ''}&limit=50`, { player });

/** Opening the Friends screen: the list and the waiting challenges, together. */
export async function openFriends(player) {
  const [list] = await Promise.all([request('GET', '/friends', { player }), request('GET', '/friends/challenges', { player })]);
  return list;
}

export const addFriend = (player, code) => request('POST', '/friends', { player, body: { code } });

/** The player asked accepts the first friend request waiting for them. */
export async function acceptFirstRequest(player) {
  const list = await request('GET', '/friends', { player });
  return request('POST', `/friends/requests/${list.requests[0].id}/accept`, { player });
}

/** A challenges B; B opens Friends, sees it and joins as the v106 client does, with `DELETE /friends/challenges/:code` (accept under its old name). */
export async function challenge(a, b, friendId) {
  const { roomCode } = await request('POST', '/h2h/challenge', { player: a, body: { friendId, n: 6 } });
  await openFriends(b);
  await request('DELETE', `/friends/challenges/${roomCode}`, { player: b });
  return roomCode;
}

async function join(roomCode, player) {
  const socket = openSocket(`/h2h/rooms/${roomCode}/ws`);
  await socket.opened;
  socket.send({ type: 'hello', deviceId: player.deviceId, deviceKey: player.deviceKey, nickname: player.nickname });
  await socket.next('welcome');
  return socket;
}

/** Both players in the room, both ready, the countdown run, the match started. */
async function startMatch(roomCode, a, b) {
  const sa = await join(roomCode, a);
  const sb = await join(roomCode, b);
  sa.send({ type: 'ready' });
  sb.send({ type: 'ready' });
  const countdown = await sa.next('countdown');
  await Promise.all([sa.next('start'), sb.next('start')]);
  const n = countdown.n;
  return { sa, sb, n, solution: countSolutions(n, countdown.regions).first };
}

/** The marks one player sends: claws on the wrong squares, some taken back and put again, then the dragons. */
function marksFor(n, solution, o) {
  const wrong = [...Array(n * n).keys()].filter((i) => solution[Math.floor(i / n)] !== i % n);
  const list = wrong.map((index) => ({ index, mark: 1 }));
  const redo = MARKS_PER_PLAYER - list.length - n;
  for (let i = 0; i < redo / 2; i += 1) list.push({ index: wrong[i], mark: 0 });
  for (let i = 0; i < redo / 2; i += 1) list.push({ index: wrong[i], mark: 1 });
  if (o.oneWrongDragon) list.push({ index: wrong[0], mark: 2 });
  for (let row = 0; row < n - (o.oneWrongDragon ? 1 : 0); row += 1) list.push({ index: row * n + solution[row], mark: 2 });
  return list;
}

// One message every 100 ms: the room allows 30 messages in 2 s from one socket. A ping goes out after every fifth mark.
async function sendMarks(socket, marks) {
  let n = 0;
  let pings = 0;
  for (const mark of marks) {
    socket.send({ type: 'mark', seq: ++n, ...mark });
    await socket.next('mark_result');
    await sleep(100);
    if (n % 5 === 0 && pings < PINGS_PER_PLAYER) {
      pings += 1;
      socket.send({ type: 'ping', t: Date.now() });
      await socket.next('pong');
      await sleep(100);
    }
  }
  if (pings !== PINGS_PER_PLAYER) throw new Error(`sent ${pings} pings, expected ${PINGS_PER_PLAYER}`);
  return n;
}

/** A whole room-code match on a 6x6 board: about 60 marks each, pings as in three minutes of play, A wins, both leave. */
export async function roomMatch(a, b, roomCode = null) {
  const code = roomCode ?? (await request('POST', '/h2h/rooms', { player: a, body: { n: 6 } })).roomCode;
  const { sa, sb, n, solution } = await startMatch(code, a, b);
  return { roomCode: code, ...(await playToWin(sa, sb, n, solution)) };
}

/** A started match played to its end: about 60 marks each, the pings of three minutes, A wins, both leave. */
export async function playToWin(sa, sb, n, solution) {
  const marksA = marksFor(n, solution, {});
  const marksB = marksFor(n, solution, { oneWrongDragon: true });
  const sentB = await sendMarks(sb, marksB); // B is one dragon short (and has one wrong try)
  const sentA = await sendMarks(sa, marksA); // A's last dragon ends the match
  const over = await sa.next('game_over');
  await sb.next('game_over');
  sa.close();
  sb.close();
  await sleep(500);
  return { marks: { a: sentA, b: sentB }, pings: PINGS_PER_PLAYER * 2, winner: over.winner, reason: over.reason };
}

/** A short match that only gets a room to its end (not measured): both join, start, and one forfeits. */
export async function shortMatch(roomCode, a, b) {
  const { sa, sb } = await startMatch(roomCode, a, b);
  sb.send({ type: 'forfeit' });
  await sa.next('game_over');
  sa.close();
  sb.close();
  await sleep(500);
}

/** Quick match: both players queue, the Matchmaker pairs them into a new room and closes the two queue sockets. */
export async function quickMatchPairing(a, b) {
  const queue = async (player) => {
    const socket = openSocket('/h2h/quickmatch/ws');
    await socket.opened;
    socket.send({ type: 'hello', deviceId: player.deviceId, deviceKey: player.deviceKey, nickname: player.nickname });
    return socket;
  };
  const sa = await queue(a);
  await sa.next('queued');
  const sb = await queue(b);
  const [ma, mb] = await Promise.all([sa.next('matched'), sb.next('matched')]);
  if (ma.roomCode !== mb.roomCode) throw new Error('the two players were not paired into one room');
  await sleep(300);
  return ma.roomCode;
}

export const deleteMyData = (player) => request('DELETE', '/device', { player });
