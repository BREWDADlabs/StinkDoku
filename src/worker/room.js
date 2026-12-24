import { publicNickname } from './nickname.js';
import { DurableObject } from 'cloudflare:workers';
import { verifyDeviceCredentials } from './auth.js';
import { tellHub } from './notify.js';
import {
  backToLobby, bothConnected, challengeOf, closeInvite, guestAccepted, guestWaitOver, isAuto, lobbyFrame, mayJoin,
  rekeyChallenge, seatRow, seated, setPlaying, shouldStart,
} from './challenge-room.js';
import { pickBoard } from './rooms.js';
import { mayRecordWin, rematchBlock, scrubPlayer } from './room-limits.js';
import { clearGrace, graceVerdict, startGrace } from './room-grace.js';

const MESSAGE_LIMIT_BYTES = 4096;
const RATE_WINDOW_MS = 2000;
const RATE_MAX_MESSAGES = 30;
const COUNTDOWN_MS = 3000;
const GRACE_MS = 30_000; // reconnect window after a drop
const LOBBY_MS = 10 * 60_000; // empty-lobby lifetime
const MATCH_MS = 15 * 60_000; // hard match limit
const CLEANUP_MS = 5 * 60_000; // storage lifetime after the match ends

function otherSlot(slot) {
  return slot === 'p1' ? 'p2' : 'p1';
}

// One MatchRoom per room code. SQLite-backed Durable Object using the
// WebSocket Hibernation API. The room is the referee: it holds the solution, checks
// every dragon, counts puffs and decides the winner.
//
// Phases: lobby -> countdown (3 s) -> playing -> finished (-> countdown again on a rematch).
// Client messages: hello, ready, mark, forfeit, rematch, ping.
// Server messages: welcome, lobby, countdown, start, state, mark_result,
//   opponent_progress, opponent_status, game_over, room_full, pong, error.
// Close codes: 4001 bad or missing hello, 4002 room full, 4004 no such room
//   (the client stops retrying on these, see app/src/platform/h2hClient.ts).
// A friend challenge's room also knows its two players and starts by itself; those rules are in
// challenge-room.js (docs/FRIENDS_PROTOCOL.md section 7).
export class MatchRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.messageTimes = new Map();
    this.tail = Promise.resolve();
  }

  // Runs room work one piece at a time. Every handler reads the room state, waits
  // (D1 for the device check and the match row) and writes the state back; a wait on
  // anything other than this object's own storage lets the next event start, so two
  // events could both read the old state and the later write would drop the earlier one
  // (two players in slot p1, a match recorded twice). Everything that changes the
  // room goes through here: messages, closes, alarms and the RPC calls.
  serial(task) {
    const run = this.tail.then(task);
    this.tail = run.catch(() => {});
    return run;
  }

  // RPC: initialise a room once (called by POST /h2h/rooms).
  init(options) {
    return this.serial(() => this.initRoom(options));
  }

  async initRoom({ code, n = 6, seed, regions, solution, challenge }) {
    const existing = await this.ctx.storage.get('state');
    if (existing) return { ok: false, code: 'already_initialized' };
    const state = {
      code,
      n,
      seed,
      regions,
      solution,
      phase: 'lobby',
      players: {},
      matchNo: 0,
      deadlines: { lobby: Date.now() + LOBBY_MS },
    };
    const friends = challengeOf(challenge);
    if (friends) state.challenge = friends;
    await this.ctx.storage.put('state', state);
    // Every room ends by its lobby deadline even if nobody ever opens a socket to it.
    await this.scheduleAlarm(state);
    return { ok: true };
  }

  // RPC: lightweight status check used by the route before forwarding an upgrade.
  async info() {
    const state = await this.ctx.storage.get('state');
    return state ? { initialized: true, phase: state.phase, n: state.n } : { initialized: false };
  }

  // Track the player's active room so the Worker can end it when the player
  // deletes their data. The row lives for the room's whole lifetime
  // (lobby through the rematch window) and is cleared when the room is abandoned
  // or cleaned up.
  // The player's live hub is told when the row is new or gone (friends of a visible player see
  // "in a match"), best effort.
  // In a challenge room the row starts as "not playing" and the hub is told when the countdown
  // begins instead (setPlaying), so `match` means countdown or playing there.
  async trackActiveRoom(playerId, code, isNew = true, challenge = false) {
    if (challenge) { await seatRow(this.env, playerId, code, Date.now()); return; }
    await this.env.DB.prepare(
      'insert into active_rooms (player_id, room_code, updated_at) values (?, ?, ?) on conflict (player_id, room_code) do update set updated_at = excluded.updated_at'
    ).bind(playerId, code, Date.now()).run();
    if (isNew) await tellHub(this.env, null, playerId, 'friendChanged', playerId);
  }

  async clearActiveRoom(code) {
    const gone = await this.env.DB.prepare('delete from active_rooms where room_code = ? returning player_id, playing').bind(code).all();
    // A row that was not "playing" was not shown to friends, so its going changes nothing for them.
    for (const row of gone.results || []) {
      if (row.playing) await tellHub(this.env, null, row.player_id, 'friendChanged', row.player_id);
    }
  }

  // The lobby ends without a match: everyone here is told, a challenge's open invitation is
  // closed (unless the caller has dealt with it), and the room's storage is deleted (a later
  // hello gets no_room, close 4004).
  async closeLobby(state, { invite = true } = {}) {
    state.phase = 'finished';
    await this.ctx.storage.put('state', state);
    this.broadcast(state, { type: 'game_over', reason: 'abandoned', winner: null });
    if (invite) await closeInvite(this.env, state, Date.now());
    await this.clearActiveRoom(state.code);
    await this.ctx.storage.deleteAll();
  }

  // RPC: the accept route, after the invitation became accepted. Answers whether the room can
  // still take the guest, and starts the host's 20-second wait for them (challenge-room.js).
  guestAccepted() {
    return this.serial(async () => {
      const state = await this.ctx.storage.get('state');
      const answer = guestAccepted(state, Date.now());
      if (answer.changed) {
        await this.ctx.storage.put('state', state);
        await this.scheduleAlarm(state);
      }
      return { ok: answer.ok };
    });
  }

  // RPC: the challenger canceled or left (the cancel route, which has already checked in D1 that
  // the caller is this room's challenger). Ends the room while it is a lobby, whether or not the
  // host ever opened a socket to it. From the countdown on it does nothing: a cancel never
  // forfeits a match. A room that is not a challenge is ended only for a player who sits in it.
  endLobbyForHost(playerId) {
    return this.serial(async () => {
      const state = await this.ctx.storage.get('state');
      if (!state || state.phase !== 'lobby') return { ok: false };
      const seat = ['p1', 'p2'].some((slot) => state.players[slot] && state.players[slot].playerId === playerId);
      if (!state.challenge && !seat) return { ok: false };
      // The cancel route has settled the invitation in D1 before it calls this.
      await this.closeLobby(state, { invite: false });
      return { ok: true };
    });
  }

  // A countdown is called off in a room that starts by itself: back to the lobby, with a frame
  // that says why. The countdown starts again when both players are connected (handleHello).
  async callOff(state) {
    backToLobby(state, Date.now());
    await this.ctx.storage.put('state', state);
    await this.scheduleAlarm(state);
    this.broadcast(state, lobbyFrame(state, this.playerList(state), 'not_connected'));
    await setPlaying(this.env, state, false);
  }

  // Is another socket of this seat open? (A player who reconnected before the old socket closed.)
  hasOtherSocket(ws, slot) {
    return this.ctx.getWebSockets().some((socket) => {
      if (socket === ws || socket.readyState !== 1) return false;
      const attachment = socket.deserializeAttachment();
      return Boolean(attachment && attachment.slot === slot);
    });
  }

  // RPC: two players were merged (a link code or Game Center): the seat held under the old id now belongs to the new one,
  // so the match is recorded for the player that still exists.
  rekeyPlayer(oldId, newId) {
    return this.serial(async () => {
      const state = await this.ctx.storage.get('state');
      if (!state || !state.players) return { ok: false };
      let changed = false;
      for (const slot of ['p1', 'p2']) {
        if (state.players[slot] && state.players[slot].playerId === oldId) { state.players[slot].playerId = newId; changed = true; }
      }
      if (rekeyChallenge(state, oldId, newId)) changed = true;
      if (changed) await this.ctx.storage.put('state', state);
      return { ok: changed };
    });
  }

  // RPC: end the match for a player who just deleted their data.
  // Idempotent — no-op when the player is not here or the match already ended.
  endForPlayer(playerId) {
    return this.serial(() => this.endRoomForPlayer(playerId));
  }

  async endRoomForPlayer(playerId) {
    const state = await this.ctx.storage.get('state');
    if (!state || !state.players) return { ok: false };
    const slot = ['p1', 'p2'].find((s) => state.players[s] && state.players[s].playerId === playerId);
    if (!slot) return { ok: false };
    if (state.phase === 'lobby') {
      await this.closeLobby(state);
      return { ok: true };
    }
    const alreadyFinished = state.phase === 'finished';
    if (!alreadyFinished) await this.finish(state, otherSlot(slot), 'abandoned');
    scrubPlayer(state, playerId); // after finish, which records the match; the caller then scrubs the database rows
    await this.ctx.storage.put('state', state);
    return alreadyFinished ? { ok: true, alreadyFinished } : { ok: true };
  }

  async fetch(request) {
    const upgrade = request.headers.get('Upgrade');
    if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
      return new Response(JSON.stringify({ error: 'upgrade_required' }), {
        status: 426,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const state = await this.ctx.storage.get('state');
    if (!state) {
      return new Response(JSON.stringify({ error: 'no_room' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ slot: null, deviceId: null });
    // `hello` must be the first message within 10 s or the socket is closed.
    setTimeout(() => {
      try {
        const attachment = server.deserializeAttachment();
        if (!attachment || !attachment.slot) server.close(4001, 'no_hello');
      } catch {
        /* socket already gone */
      }
    }, 10_000);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const size = typeof message === 'string' ? message.length : message.byteLength || 0;
    if (size > MESSAGE_LIMIT_BYTES) {
      this.send(ws, { type: 'error', code: 'message_too_big' });
      return;
    }
    if (!this.checkRate(ws)) {
      this.send(ws, { type: 'error', code: 'rate_limited' });
      return;
    }
    let data;
    try {
      data = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));
    } catch {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    const type = data && data.type;
    if (type === 'ping') { this.send(ws, { type: 'pong', t: data.t }); return; }
    await this.serial(() => this.handleMessage(ws, data, type));
  }

  async handleMessage(ws, data, type) {
    if (type === 'hello') { await this.handleHello(ws, data); return; }
    if (type === 'ready') { await this.handleReady(ws); return; }
    if (type === 'mark') { await this.handleMark(ws, data); return; }
    if (type === 'forfeit') { await this.handleForfeit(ws); return; }
    if (type === 'rematch') { await this.handleRematch(ws); return; }
    this.send(ws, { type: 'error', code: 'bad_message' });
  }

  webSocketClose(ws) {
    return this.serial(() => this.handleClose(ws));
  }

  async handleClose(ws) {
    const attachment = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null;
    if (!attachment || !attachment.slot) return;
    const state = await this.ctx.storage.get('state');
    if (!state || !state.players || !state.players[attachment.slot]) return;
    // An older socket of a player who has already reconnected is not a drop.
    if (this.hasOtherSocket(ws, attachment.slot)) return;
    state.players[attachment.slot].connected = false;
    // A room that starts by itself never lets a countdown run on with a player gone.
    if (state.phase === 'countdown' && isAuto(state)) { await this.callOff(state); return; }
    if (state.phase === 'playing') {
      const graceEndsAt = startGrace(state, attachment.slot, Date.now() + GRACE_MS);
      this.sendToSlot(otherSlot(attachment.slot), { type: 'opponent_status', connected: false, graceEndsAt });
    }
    await this.ctx.storage.put('state', state);
    this.broadcast(state, lobbyFrame(state, this.playerList(state)));
    await this.scheduleAlarm(state);
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, 'error');
    } catch {
      /* ignore */
    }
  }

  // ---- helpers ----

  send(ws, message) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      /* closed */
    }
  }

  playerList(state) {
    return Object.entries(state.players || {}).map(([slot, player]) => ({
      slot,
      nickname: player.nickname,
      connected: player.connected,
      ready: player.ready,
      ...(state.challenge ? { auto: Boolean(player.auto) } : {}),
    }));
  }

  // Frames go only to seated sockets (the attachment names a slot): a socket that has not said hello yet is a
  // stranger and sees no names or board. A player's own welcome is sent directly, after the seat is recorded.
  broadcast(state, message) {
    const payload = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        const attachment = socket.deserializeAttachment();
        if (!attachment || !attachment.slot) continue;
        socket.send(payload);
      } catch {
        /* closed */
      }
    }
  }

  // A socket that may not stay: one frame that says why, then the close code the client acts on.
  turnAway(ws, frame, code, reason) {
    this.send(ws, frame);
    try { ws.close(code, reason); } catch { /* ignore */ }
  }

  // `hello` = the first message: authenticate against D1 and claim a slot.
  async handleHello(ws, data) {
    const state = await this.ctx.storage.get('state');
    if (!state) return this.turnAway(ws, { type: 'error', code: 'no_room' }, 4004, 'no_room');
    const device = await verifyDeviceCredentials(this.env, data.deviceId, data.deviceKey);
    if (!device) return this.turnAway(ws, { type: 'error', code: 'bad_auth' }, 4001, 'bad_auth');
    if (device.banned) return this.turnAway(ws, { type: 'error', code: 'banned' }, 4001, 'banned');

    const players = state.players || {};
    let slot = Object.keys(players).find((key) => players[key] && players[key].playerId === device.player_id);
    const reconnecting = Boolean(slot);
    // A free seat, for a player who may sit here (a challenge room seats only its two players).
    if (!slot && (await mayJoin(this.env, state, device.player_id))) slot = ['p1', 'p2'].find((key) => !players[key]);
    if (!slot) return this.turnAway(ws, { type: 'room_full' }, 4002, 'room_full');
    players[slot] = {
      deviceId: device.id,
      playerId: device.player_id,
      // Always the nickname saved on the server (validated when it was set). A name sent
      // in `hello` is ignored: it reaches the other player's screen unchecked.
      // Outside a challenge (which only friends can send) the other player may be a stranger: the room uses the
      // player's preset-style name, never a typed one.
      nickname: state.challenge ? device.nickname : publicNickname(device.player_id, device.nickname),
      connected: true,
      ready: reconnecting && players[slot] ? players[slot].ready : false,
    };
    state.players = players;
    if (reconnecting) clearGrace(state, slot);
    if (state.challenge) seated(state, slot, data.auto);
    await this.ctx.storage.put('state', state);
    await this.trackActiveRoom(device.player_id, state.code, !reconnecting, Boolean(state.challenge));
    if (reconnecting || state.challenge) await this.scheduleAlarm(state);

    ws.serializeAttachment({ slot, deviceId: device.id });
    this.send(ws, {
      type: 'welcome',
      roomCode: state.code,
      you: { slot, nickname: players[slot].nickname },
      phase: state.phase,
      players: this.playerList(state),
      ...(state.challenge ? { challenge: true } : {}),
    });
    if (reconnecting) {
      // The board goes only to a player rejoining a match that is running. In the lobby it
      // would show the puzzle before the match (a head start), and during the countdown the
      // player gets the countdown again and waits for `start` like everyone else.
      if (state.phase === 'playing') this.sendState(ws, state, slot);
      else if (state.phase === 'countdown') this.send(ws, { type: 'countdown', startsAt: state.startsAt, n: state.n, regions: state.regions });
      this.sendToSlot(otherSlot(slot), { type: 'opponent_status', connected: true });
    }
    this.broadcast(state, lobbyFrame(state, this.playerList(state)));
    // A challenge room starts by itself once both players are here and both are new clients.
    if (shouldStart(state)) await this.startCountdown(state);
  }

  // Full resync for a reconnecting client.
  sendState(ws, state, slot) {
    const opponent = otherSlot(slot);
    const opponentMarks = (state.marks && state.marks[opponent]) || [];
    this.send(ws, {
      type: 'state',
      phase: state.phase,
      n: state.n,
      regions: state.regions,
      yourMarks: (state.marks && state.marks[slot]) || Array(state.n * state.n).fill(0),
      yourHearts: (state.hearts && state.hearts[slot] != null) ? state.hearts[slot] : 3,
      opponent: {
        dragons: opponentMarks.filter((m) => m === 2).length,
        hearts: (state.hearts && state.hearts[opponent] != null) ? state.hearts[opponent] : 3,
        connected: Boolean(state.players[opponent] && state.players[opponent].connected),
      },
      startedAt: state.startedAt || null,
      deadline: (state.deadlines && state.deadlines.match) || null,
    });
  }

  // `forfeit` — immediate loss.
  async handleForfeit(ws) {
    const attachment = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null;
    const state = await this.ctx.storage.get('state');
    if (!state || !attachment || !attachment.slot) {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    if (state.phase !== 'playing' && state.phase !== 'countdown') {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    await this.finish(state, otherSlot(attachment.slot), 'forfeit');
  }

  // `rematch` — both players must vote; a new board replaces the one just played.
  async handleRematch(ws) {
    const attachment = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null;
    const state = await this.ctx.storage.get('state');
    if (!state || !attachment || !attachment.slot) {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    if (state.phase !== 'finished') {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    const blocked = rematchBlock(state);
    if (blocked) {
      this.send(ws, { type: 'error', code: blocked });
      return;
    }
    await this.castRematchVote(state, attachment.slot);
  }

  // One player's vote for another match. With both votes in, the next board is drawn and the countdown starts.
  async castRematchVote(state, slot) {
    state.rematchVotes = state.rematchVotes || {};
    state.rematchVotes[slot] = true;
    // A Ready saved by the Worker before this one (a ready flag in a finished room) is a vote too.
    const voted = (key) => state.rematchVotes[key] || Boolean(state.players[key] && state.players[key].ready);
    if (voted('p1') && voted('p2')) {
      // From the ready-made pool (making a 9x9 board here could pass the 10 ms CPU limit), never the board just played.
      const next = pickBoard(state.n, Array.isArray(state.regions) ? state.regions.join('') : null);
      state.seed = next.seed;
      state.regions = next.regions;
      state.solution = next.solution;
      state.matchNo = (state.matchNo || 0) + 1;
      state.rematchVotes = {};
      await this.startCountdown(state);
      return;
    }
    await this.ctx.storage.put('state', state);
  }

  // Approximate per-socket message rate cap (resets if the DO hibernates).
  checkRate(ws) {
    const now = Date.now();
    const times = (this.messageTimes.get(ws) || []).filter((t) => now - t < RATE_WINDOW_MS);
    times.push(now);
    this.messageTimes.set(ws, times);
    return times.length <= RATE_MAX_MESSAGES;
  }

  sendToSlot(slot, message) {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = typeof socket.deserializeAttachment === 'function' ? socket.deserializeAttachment() : null;
      if (attachment && attachment.slot === slot) this.send(socket, message);
    }
  }

  // `ready` — when both players are ready, start the 3 s countdown.
  async handleReady(ws) {
    const attachment = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null;
    const state = await this.ctx.storage.get('state');
    if (!state || !attachment || !attachment.slot || !state.players[attachment.slot]) {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    // In a room that starts by itself a `ready` that arrives after the start is simply ignored.
    if (isAuto(state) && (state.phase === 'countdown' || state.phase === 'playing')) return;
    if (state.phase !== 'lobby' && state.phase !== 'finished') {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    const blocked = state.phase === 'finished' ? rematchBlock(state) : null;
    if (blocked) {
      this.send(ws, { type: 'error', code: blocked });
      return;
    }
    state.players[attachment.slot].ready = true;
    this.broadcast(state, lobbyFrame(state, this.playerList(state)));
    // In a finished room `ready` is a vote for a rematch, exactly like `rematch`: a client that reconnected into the
    // finished room (it shows the lobby and Ready) is not stranded, and the same board is never played twice.
    if (state.phase === 'finished') { await this.castRematchVote(state, attachment.slot); return; }
    const bothReady = state.players.p1 && state.players.p2 && state.players.p1.ready && state.players.p2.ready;
    if (bothReady) {
      await this.startCountdown(state);
    } else {
      await this.ctx.storage.put('state', state);
    }
  }

  async startCountdown(state) {
    const now = Date.now();
    state.phase = 'countdown';
    state.startsAt = now + COUNTDOWN_MS;
    state.marks = { p1: Array(state.n * state.n).fill(0), p2: Array(state.n * state.n).fill(0) };
    state.hearts = { p1: 3, p2: 3 };
    state.players.p1.ready = false;
    state.players.p2.ready = false;
    state.startedAt = null; // a rematch countdown must not carry the last match's start time
    state.deadlines = { start: state.startsAt };
    await this.ctx.storage.put('state', state);
    await this.scheduleAlarm(state);
    this.broadcast(state, { type: 'countdown', startsAt: state.startsAt, n: state.n, regions: state.regions });
    await setPlaying(this.env, state, true);
  }

  // One alarm at a time: `state.deadlines` holds every pending deadline and the
  // alarm is always set to the earliest one.
  async scheduleAlarm(state) {
    const times = Object.values(state.deadlines || {}).filter((t) => typeof t === 'number');
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times));
    else await this.ctx.storage.deleteAlarm();
  }

  alarm() {
    return this.serial(() => this.handleAlarm());
  }

  async handleAlarm() {
    const state = await this.ctx.storage.get('state');
    if (!state) return;
    const now = Date.now();
    const deadlines = state.deadlines || {};

    if (deadlines.cleanup && now >= deadlines.cleanup) {
      await this.clearActiveRoom(state.code);
      await this.ctx.storage.deleteAll();
      return;
    }

    if (state.phase === 'countdown' && deadlines.start && now >= deadlines.start) {
      // A room that starts by itself checks once more: a match never starts with a player missing.
      if (isAuto(state) && !bothConnected(state)) { await this.callOff(state); return; }
      state.phase = 'playing';
      state.startedAt = now;
      state.deadlines = { match: now + MATCH_MS };
      await this.ctx.storage.put('state', state);
      this.broadcast(state, { type: 'start', startedAt: state.startedAt });
      await this.scheduleAlarm(state);
      return;
    }

    const verdict = state.phase === 'playing' ? graceVerdict(state, now) : null;
    if (verdict) {
      if (verdict.over) {
        await this.finish(state, verdict.winner, 'disconnect');
        return;
      }
      await this.ctx.storage.put('state', state);
    }

    if (state.phase === 'playing' && deadlines.match && now >= deadlines.match) {
      const dragons1 = (state.marks.p1 || []).filter((m) => m === 2).length;
      const dragons2 = (state.marks.p2 || []).filter((m) => m === 2).length;
      const winner = dragons1 === dragons2 ? null : dragons1 > dragons2 ? 'p1' : 'p2';
      await this.finish(state, winner, 'timeout');
      return;
    }

    if (state.phase === 'lobby' && deadlines.lobby && now >= deadlines.lobby) {
      await this.closeLobby(state);
      return;
    }

    // The guest accepted 20 seconds ago and has not connected: the host is told (`guest_missing`).
    if (guestWaitOver(state, now)) {
      await this.ctx.storage.put('state', state);
      if (state.guestLate) this.broadcast(state, lobbyFrame(state, this.playerList(state)));
    }

    await this.scheduleAlarm(state);
  }

  // `mark` — server-authoritative board updates.
  async handleMark(ws, data) {
    const attachment = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null;
    const state = await this.ctx.storage.get('state');
    if (!state || !attachment || !attachment.slot) {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    const slot = attachment.slot;
    if (state.phase !== 'playing') {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    const n = state.n;
    const index = data.index;
    const mark = data.mark;
    if (!Number.isInteger(index) || index < 0 || index >= n * n || ![0, 1, 2].includes(mark)) {
      this.send(ws, { type: 'error', code: 'bad_message' });
      return;
    }
    const marks = state.marks[slot];
    if (mark === 2 && state.solution[Math.floor(index / n)] !== index % n) {
      state.hearts[slot] -= 1;
      marks[index] = 0;
      await this.ctx.storage.put('state', state);
      this.send(ws, { type: 'mark_result', seq: data.seq, index, mark: 0, ok: false, hearts: state.hearts[slot] });
      this.broadcastOpponent(state, slot);
      if (state.hearts[slot] <= 0) await this.finish(state, otherSlot(slot), 'out_of_hearts');
      return;
    }
    marks[index] = mark;
    await this.ctx.storage.put('state', state);
    this.send(ws, { type: 'mark_result', seq: data.seq, index, mark, ok: true, hearts: state.hearts[slot] });
    this.broadcastOpponent(state, slot);
    if (mark === 2 && marks.filter((m) => m === 2).length === n) await this.finish(state, slot, 'solved');
  }

  // Counts only — never positions. Tells the OTHER player how the
  // acting player is doing.
  broadcastOpponent(state, slot) {
    const opponent = otherSlot(slot);
    const marks = state.marks[slot] || [];
    this.sendToSlot(opponent, {
      type: 'opponent_progress',
      dragons: marks.filter((m) => m === 2).length,
      hearts: state.hearts[slot],
    });
  }

  async finish(state, winnerSlot, reason) {
    // A match that ended in the countdown never started: players are told as usual, but nothing is recorded.
    const started = state.phase === 'playing';
    state.phase = 'finished';
    state.endedAt = Date.now();
    state.finishedCount = (state.finishedCount || 0) + 1;
    state.deadlines = { cleanup: state.endedAt + CLEANUP_MS };
    await this.ctx.storage.put('state', state);
    await this.scheduleAlarm(state);
    const elapsed = started && state.startedAt ? state.endedAt - state.startedAt : null;
    const winnerId = winnerSlot ? state.players[winnerSlot].playerId : null;
    const seats = ['p1', 'p2'].map((slot) => state.players[slot] && state.players[slot].playerId);
    const record = started && await mayRecordWin(this.env, winnerId, state.endedAt, seats).catch(() => true);
    this.broadcast(state, { type: 'game_over', reason, winner: winnerSlot });
    try {
      const p1 = state.players.p1 ? state.players.p1.playerId : 'unknown';
      const p2 = state.players.p2 ? state.players.p2.playerId : 'unknown';
      if (record) await this.env.DB.prepare(
        'insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, p1_ms, p2_ms, started_at, ended_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        crypto.randomUUID(), state.code, state.n, state.seed, p1, p2,
        winnerId, reason,
        winnerSlot === 'p1' ? elapsed : null, winnerSlot === 'p2' ? elapsed : null,
        state.startedAt || state.endedAt, state.endedAt
      ).run();
    } catch (error) {
      console.error('h2h_matches insert failed:', (error && error.message) || error);
    }
    await setPlaying(this.env, state, false);
  }
}
