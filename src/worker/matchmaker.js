import { DurableObject } from 'cloudflare:workers';
import { verifyDeviceCredentials } from './auth.js';
import { QUICK_MATCH_SIZE, createRoom } from './rooms.js';
import { ipKey } from './ratelimit.js';

const QUEUE_TIMEOUT_MS = 60_000;
const HELLO_TIMEOUT_MS = 10_000;

/**
 * Anyone can open this socket before saying who they are, so it is limited. A real client sends one hello (about 150
 * bytes), a ping every 15 s and perhaps a cancel; these limits are far above that. Over a limit the socket is closed:
 * 1009 for a message that is too big, 1008 for too many messages or too many sockets.
 */
export const MATCHMAKER_LIMITS = Object.freeze({
  /** Largest message accepted, in bytes. */
  messageBytes: 1024,
  /** Messages one socket may send within `windowMs`. */
  messagesPerWindow: 10,
  windowMs: 2000,
  /** Sockets one client address may hold open before saying hello. */
  socketsPerAddress: 8,
});

// Single global Matchmaker instance (`idFromName('global')`).
// Players queue over a WebSocket; the first two distinct devices are paired into
// a fresh room and both get `{type:'matched', roomCode}` before their sockets
// close. If nobody shows up within 60 s the queued players get `no_match`.
export class Matchmaker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.tail = Promise.resolve();
  }

  // One hello at a time: checking the device and making the room both wait on other
  // services, and a hello handled during that wait would pair the same two players again.
  serial(task) {
    const run = this.tail.then(task);
    this.tail = run.catch(() => {});
    return run;
  }

  async fetch(request) {
    const upgrade = request.headers.get('Upgrade');
    if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
      return new Response(JSON.stringify({ error: 'upgrade_required' }), {
        status: 426,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    // Cloudflare always sends the client address; without it (a local server) the per-address limit is not applied.
    const rawIp = request.headers.get('cf-connecting-ip');
    const ip = rawIp ? ipKey(rawIp) : null;
    const waiting = ip ? this.ctx.getWebSockets().filter((socket) => this.waitingFrom(socket, ip)).length : 0;
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ deviceId: null, playerId: null, nickname: null, queuedAt: null, ip });
    if (waiting >= MATCHMAKER_LIMITS.socketsPerAddress) {
      server.close(1008, 'too_many_sockets');
      return new Response(null, { status: 101, webSocket: client });
    }
    setTimeout(() => {
      try {
        const attachment = server.deserializeAttachment();
        if (!attachment || !attachment.deviceId) server.close(4001, 'no_hello');
      } catch {
        /* gone */
      }
    }, HELLO_TIMEOUT_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const size = typeof message === 'string' ? new TextEncoder().encode(message).byteLength : message.byteLength || 0;
    if (size > MATCHMAKER_LIMITS.messageBytes) {
      try { ws.close(1009, 'message_too_big'); } catch { /* gone */ }
      return;
    }
    if (!this.withinRate(ws)) {
      try { ws.close(1008, 'rate_limited'); } catch { /* gone */ }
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
    if (type === 'hello') { await this.serial(() => this.handleHello(ws, data)); return; }
    if (type === 'cancel') { this.dequeue(ws); return; }
    this.send(ws, { type: 'error', code: 'bad_message' });
  }

  // RPC: a player was banned. Whoever of theirs waits in the queue is told and closed, so nobody is paired with them.
  dropPlayer(playerId) {
    return this.serial(async () => {
      for (const socket of this.queued()) {
        if (socket.deserializeAttachment().playerId !== playerId) continue;
        this.send(socket, { type: 'error', code: 'banned' });
        socket.serializeAttachment({ deviceId: null, playerId: null, nickname: null, queuedAt: null });
        try { socket.close(4001, 'banned'); } catch { /* ignore */ }
      }
    });
  }

  async webSocketClose(ws) {
    this.dequeue(ws);
  }

  async webSocketError(ws) {
    this.dequeue(ws);
  }

  // Each queued player waits a full QUEUE_TIMEOUT_MS from their own queuedAt; the
  // alarm then re-arms for whoever is still waiting.
  async alarm() {
    const now = Date.now();
    for (const socket of this.queued()) {
      const { queuedAt } = socket.deserializeAttachment();
      if ((queuedAt || 0) > now - QUEUE_TIMEOUT_MS) continue;
      this.send(socket, { type: 'no_match' });
      socket.serializeAttachment({ deviceId: null, playerId: null, nickname: null, queuedAt: null });
      try { socket.close(1000, 'no_match'); } catch { /* ignore */ }
    }
    const remaining = this.queued();
    if (remaining.length) {
      await this.ctx.storage.setAlarm((remaining[0].deserializeAttachment().queuedAt || now) + QUEUE_TIMEOUT_MS);
    }
  }

  // ---- helpers ----

  /** True for an open socket from `ip` that has not said hello yet (or has cancelled and not left). */
  waitingFrom(socket, ip) {
    try {
      const attachment = socket.deserializeAttachment();
      return Boolean(attachment && attachment.ip === ip && !attachment.deviceId);
    } catch {
      return false;
    }
  }

  /** Counts this socket's recent messages; false once it sends more than the limit within the window. */
  withinRate(ws) {
    if (!this.messageTimes) this.messageTimes = new WeakMap(); // kept in memory only: it resets if the object sleeps
    const now = Date.now();
    const times = (this.messageTimes.get(ws) || []).filter((t) => now - t < MATCHMAKER_LIMITS.windowMs);
    times.push(now);
    this.messageTimes.set(ws, times);
    return times.length <= MATCHMAKER_LIMITS.messagesPerWindow;
  }

  send(ws, message) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      /* closed */
    }
  }

  queued() {
    return this.ctx
      .getWebSockets()
      .filter((socket) => {
        const attachment = typeof socket.deserializeAttachment === 'function' ? socket.deserializeAttachment() : null;
        return Boolean(attachment && attachment.deviceId);
      })
      .sort((a, b) => (a.deserializeAttachment().queuedAt || 0) - (b.deserializeAttachment().queuedAt || 0));
  }

  dequeue(ws) {
    try {
      const attachment = ws.deserializeAttachment();
      if (attachment) ws.serializeAttachment({ ...attachment, deviceId: null, queuedAt: null });
    } catch {
      /* gone */
    }
  }

  async handleHello(ws, data) {
    const device = await verifyDeviceCredentials(this.env, data.deviceId, data.deviceKey);
    if (!device) {
      this.send(ws, { type: 'error', code: 'bad_auth' });
      try { ws.close(4001, 'bad_auth'); } catch { /* ignore */ }
      return;
    }
    if (device.banned) {
      this.send(ws, { type: 'error', code: 'banned' });
      try { ws.close(4001, 'banned'); } catch { /* ignore */ }
      return;
    }
    ws.serializeAttachment({ deviceId: device.id, playerId: device.player_id, nickname: device.nickname, queuedAt: Date.now() });
    this.send(ws, { type: 'queued' });

    const alarm = await this.ctx.storage.getAlarm();
    if (alarm == null) await this.ctx.storage.setAlarm(Date.now() + QUEUE_TIMEOUT_MS);

    const queue = this.queued();
    const first = queue[0];
    const partner = queue.find(
      (socket) => socket !== first && socket.deserializeAttachment().playerId !== first.deserializeAttachment().playerId
    );
    if (first && partner) await this.pair(first, partner);
  }

  async pair(wsA, wsB) {
    const roomCode = await createRoom(this.env, QUICK_MATCH_SIZE);
    for (const socket of [wsA, wsB]) {
      this.send(socket, { type: 'matched', roomCode });
      socket.serializeAttachment({ deviceId: null, playerId: null, nickname: null, queuedAt: null });
      try { socket.close(1000, 'matched'); } catch { /* ignore */ }
    }
  }
}
