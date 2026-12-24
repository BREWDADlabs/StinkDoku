import { DurableObject } from 'cloudflare:workers';
import { nowMs } from './util.js';
import { deviceBelongs } from './auth.js';
import { LIVE_PROTOCOL, isUpgrade, liveSettings, ticketOf, verifyLiveTicket } from './live.js';
import { challengeLists } from './challenges.js';
import { hubStub } from './notify.js';
import { CLOSE_FLOOD, CLOSE_TOO_BIG, FRAME_LIMIT, FloodGuard, frameSize } from './hub-flood.js';
import { audienceOf, visibleStates, writeLease } from './visibility.js';

// PlayerHub: one Durable Object per player (`idFromName(playerId)`) that holds that player's live
// sockets (Friends Live, docs/FRIENDS_PROTOCOL.md section 6).
//
// It keeps no truth. Its whole state is its sockets (each with an attachment
// `{ playerId, deviceId, openedAt, renewedAt, seen }`) and ONE storage key, `nonces`. Invitations,
// privacy and presence are in D1. After a restart sockets drop, clients reconnect, and `hello`
// lists everything again.
//
// Free plan rules: there is NO alarm and no timer anywhere in this class. The keep-alive `ping` is
// answered by the runtime (`setWebSocketAutoResponse`) without waking the object. The only client
// message that runs code is `renew`.
//
// The ticket is a credential: it is never logged and never sent back.

export const FANOUT_MAX = 40; // friends told per change; Free allows 50 subrequests
const SILENT_MS = 60_000;
const CLOSE_DEVICE = 4001;
const CLOSE_MERGED = 4003;
const CLOSE_SILENT = 4008;

function refuse(error, status) {
  return new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

function attachmentOf(ws) {
  try {
    return ws.deserializeAttachment() || null;
  } catch {
    return null;
  }
}

export class PlayerHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.tail = Promise.resolve();
    this.closed = new WeakSet();
    this.flood = new FloodGuard();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // One piece of work at a time (the same queue as MatchRoom): opening, renewing and closing each
  // count sockets and then wait for D1, and must not see each other half done. `push` is NOT
  // queued: two hubs telling each other about a change would otherwise wait on each other forever.
  serial(task) {
    const run = this.tail.then(task);
    this.tail = run.then(() => {}, () => {});
    return run;
  }

  // Sockets that are open and not already closed by this hub.
  live(except) {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws === except || this.closed.has(ws)) return false;
      const attachment = attachmentOf(ws);
      return Boolean(attachment) && !attachment.gone;
    });
  }

  // GET /api/v1/live/ws, forwarded by the Worker, which has already checked the ticket. It is
  // checked again here, so nothing but a signed ticket can open a socket whatever calls the hub.
  async fetch(request) {
    if (!isUpgrade(request)) return refuse('upgrade_required', 426);
    const now = nowMs(this.env);
    const claims = await verifyLiveTicket(this.env.TOKEN_SECRET, ticketOf(request), now);
    if (!claims) return refuse('bad_ticket', 401);
    // A ticket only opens its own player's hub.
    if (this.ctx.id.name && this.ctx.id.name !== claims.playerId) return refuse('bad_ticket', 401);
    return this.serial(() => this.open(claims, now)).catch(() => refuse('live_unavailable', 503));
  }

  // A ticket opens one socket. Unexpired nonces live in one key: one read and one write per
  // connection, and the entries that ran out are dropped by that same write.
  async useNonce(claims, now) {
    const stored = (await this.ctx.storage.get('nonces')) || {};
    if (stored[claims.nonce] > now) return false;
    const kept = {};
    for (const [nonce, exp] of Object.entries(stored)) if (exp > now) kept[nonce] = exp;
    kept[claims.nonce] = claims.exp;
    await this.ctx.storage.put('nonces', kept);
    return true;
  }

  async open(claims, now) {
    if (!(await this.useNonce(claims, now))) return refuse('bad_ticket', 401);
    const { playerId, deviceId } = claims;
    let hello;
    try {
      // A ticket is up to 30 s old: the device may have been unlinked or the player banned since.
      if (!(await deviceBelongs(this.env, deviceId, playerId))) return refuse('bad_ticket', 401);
      hello = await this.hello(playerId, now);
    } catch {
      return refuse('live_unavailable', 503); // D1 cannot be read: no socket, the client polls
    }
    const pair = new WebSocketPair();
    const server = pair[1];
    const first = this.live().length === 0;
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId, deviceId, openedAt: now, renewedAt: now, seen: false });
    // Every open writes the lease, so a reconnect that overlaps the old socket starts with a full one.
    const seen = await this.lease(playerId, now + liveSettings(this.env).leaseS * 1000);
    if (seen !== null) this.remember(seen);
    server.send(JSON.stringify(hello));
    if (first && seen) await this.announce(playerId);
    // The answer names `sd-live` only. Echoing the second value would put the ticket in a response header.
    return new Response(null, { status: 101, webSocket: pair[0], headers: { 'Sec-WebSocket-Protocol': LIVE_PROTOCOL } });
  }

  // The first frame: everything the client needs to rebuild its inbox and its friends' states.
  async hello(playerId, now) {
    const { leaseS, renewS } = liveSettings(this.env);
    const [lists, states] = await Promise.all([challengeLists(this.env, playerId, now), visibleStates(this.env, playerId, now)]);
    return {
      type: 'hello', mode: 'ws', renewS, leaseS, serverTime: now,
      invites: lists.challenges, outgoing: lists.outgoing,
      friends: [...states].map(([id, state]) => ({ id, state })),
    };
  }

  // Writes the D1 lease. Answers whether the player chose to be seen, or null when the write
  // failed (the daily D1 allowance is used up, or the player is gone): presence fades, nothing breaks.
  async lease(playerId, until) {
    try {
      return await writeLease(this.env, playerId, until);
    } catch {
      return null;
    }
  }

  // Keeps "this player may be seen" on every socket, so a hidden player's match start and end
  // need no D1 read at all. The fan-out query checks the real switch again before anything is sent.
  remember(seen) {
    for (const ws of this.live()) ws.serializeAttachment({ ...attachmentOf(ws), seen });
  }

  // Tells the friends who hold a live lease what this player is doing now. `gone`: say `null` to
  // everyone who could see the player a moment ago. `quiet`: say nothing if the state is `null`.
  async announce(playerId, { gone = false, quiet = false } = {}) {
    try {
      const { ids, inMatch } = await audienceOf(this.env, playerId, nowMs(this.env), FANOUT_MAX, gone);
      const state = gone ? null : inMatch ? 'match' : this.live().length ? 'online' : null;
      if (quiet && state === null) return;
      const frame = { type: 'friend', id: playerId, state };
      await Promise.allSettled(ids.map((id) => hubStub(this.env, id).push(frame)));
    } catch {
      // Best effort: friends read the truth again on their next list load or connect.
    }
  }

  webSocketMessage(ws, message) {
    if (this.closed.has(ws)) return undefined;
    if (frameSize(message) > FRAME_LIMIT) return this.end([ws], CLOSE_TOO_BIG, 'too_big');
    if (this.flood.exceeded(ws)) return this.end([ws], CLOSE_FLOOD, 'rate');
    if (typeof message !== 'string') return undefined;
    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return undefined;
    }
    if (!data || data.type !== 'renew') return undefined;
    return this.serial(() => this.renew(ws, nowMs(this.env)));
  }

  // `renew`: the device is checked again, the lease is extended, and this player's other sockets
  // that have been silent for over a minute are closed.
  async renew(ws, now) {
    const mine = attachmentOf(ws);
    if (!mine || mine.gone || this.closed.has(ws)) return;
    const { leaseS, renewS } = liveSettings(this.env);
    // One renewal per socket per half period, so a client cannot spend D1 writes by repeating it.
    if (now - mine.renewedAt < renewS * 500) return;
    let allowed = true;
    try {
      allowed = await deviceBelongs(this.env, mine.deviceId, mine.playerId);
    } catch {
      // D1 cannot be read right now: the socket stays, the next renewal asks again.
    }
    if (!allowed) {
      this.shut(this.live().filter((other) => attachmentOf(other).deviceId === mine.deviceId), CLOSE_DEVICE, 'device');
      await this.settle(mine.playerId);
      return;
    }
    ws.serializeAttachment({ ...mine, renewedAt: now });
    const seen = await this.lease(mine.playerId, now + leaseS * 1000);
    if (seen !== null) this.remember(seen);
    this.shut(this.live(ws).filter((other) => now - this.lastHeard(other) > SILENT_MS), CLOSE_SILENT, 'silent');
  }

  // When a socket last showed life: its newest `ping` (recorded by the runtime), else its opening.
  lastHeard(ws) {
    const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws);
    return Math.max(attachmentOf(ws).openedAt || 0, pinged ? pinged.getTime() : 0);
  }

  // Closes sockets from this side. They stop counting at once, before the peer has answered.
  shut(sockets, code, reason, frame) {
    for (const ws of sockets) {
      this.closed.add(ws);
      try {
        if (frame) ws.send(JSON.stringify(frame));
        ws.serializeAttachment({ ...attachmentOf(ws), gone: true });
        ws.close(code, reason);
      } catch {
        // Already closed.
      }
    }
  }

  // After sockets went away: when none is left the lease is set to 0 and friends are told. While
  // one is left (a second device, or the new socket of a reconnect) nothing is written.
  async settle(playerId, { gone = false, wasSeen = false } = {}) {
    if (!playerId || this.live().length) return;
    const seen = await this.lease(playerId, 0);
    if (gone ? wasSeen : seen) await this.announce(playerId, { gone });
  }

  webSocketClose(ws, code) {
    const attachment = attachmentOf(ws);
    const already = this.closed.has(ws) || !attachment || attachment.gone;
    this.closed.add(ws);
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closed');
    } catch {
      // Already closed.
    }
    if (already) return undefined;
    return this.serial(() => this.settle(attachment.playerId));
  }

  webSocketError(ws) {
    return this.webSocketClose(ws, 1011);
  }

  // ---- RPC, called by Worker routes, MatchRoom and other hubs. None of them returns anything:
  // an answer could tell the caller whether this player is connected.

  // Sends a frame (or several) to every socket of this player.
  async push(frames) {
    const texts = [].concat(frames).map((frame) => JSON.stringify(frame));
    for (const ws of this.live()) {
      try {
        for (const text of texts) ws.send(text);
      } catch {
        // Closed in the meantime.
      }
    }
  }

  // The player's state may have changed: a match began or ended (no `change`), or the player
  // switched "show online" (`change.showOnline`). A hidden player's match changes stop at the
  // remembered flag: no read, no event.
  async friendChanged(playerId, change) {
    await this.serial(async () => {
      if (change && typeof change.showOnline === 'boolean') {
        this.remember(change.showOnline);
        await this.announce(playerId, change.showOnline ? { quiet: true } : { gone: true });
        return;
      }
      const sockets = this.live();
      if (sockets.length && sockets.some((ws) => attachmentOf(ws).seen)) await this.announce(playerId);
    }).catch(() => {});
  }

  // Closes sockets and, if that leaves none, clears the lease and tells friends.
  async end(sockets, code, reason, { gone = false, frame } = {}) {
    if (!sockets.length) return;
    const playerId = attachmentOf(sockets[0]).playerId;
    const wasSeen = sockets.some((ws) => attachmentOf(ws).seen);
    this.shut(sockets, code, reason, frame);
    await this.serial(() => this.settle(playerId, { gone, wasSeen })).catch(() => {});
  }

  // Delete my data, or a ban: every socket closes with 4001.
  async closeAll() {
    await this.end(this.live(), CLOSE_DEVICE, 'device', { gone: true });
  }

  // Delete my data: every socket closes with 4001 and the hub forgets everything it stored (its ticket nonces), with
  // any alarm, so nothing of the player is left in this object.
  async purge() {
    await this.closeAll();
    await this.serial(async () => {
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.deleteAlarm();
    });
  }

  // A device was unlinked: its sockets close with 4001.
  async dropDevice(deviceId) {
    await this.end(this.live().filter((ws) => attachmentOf(ws).deviceId === deviceId), CLOSE_DEVICE, 'device');
  }

  // The player was merged into another: `reconnect`, then 4003. The client gets a new ticket,
  // which leads to the surviving player's hub.
  async reconnect() {
    await this.end(this.live(), CLOSE_MERGED, 'merged', { gone: true, frame: { type: 'reconnect' } });
  }
}
