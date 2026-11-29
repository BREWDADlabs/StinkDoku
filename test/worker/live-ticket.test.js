import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { PlayerHub } from '../../src/worker/index.js';
import { LIVE_PROTOCOL, liveSettings, liveSocketRoute, liveTicketRoute, verifyLiveTicket } from '../../src/worker/live.js';
import { BASE, call, newPlayer, secondDevice } from './invite-kit.js';
import { WS_URL, connect, inHub, ticketFor, upgrade } from './live-kit.js';

// The live socket ticket and the handshake (docs/FRIENDS_PROTOCOL.md sections 3.1 and 3.2).
const TICKET_RE = /^live1\.[0-9a-f-]{36}\.[0-9a-f-]{36}\.\d+\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/;
const ticketRequest = (device) => new Request(`${BASE}/live/ticket`, { method: 'POST', headers: { Authorization: `Device ${device.deviceId}.${device.deviceKey}` } });

describe('POST /live/ticket', () => {
  it('answers a signed ticket that lives 30 seconds, with the live settings', async () => {
    const player = await newPlayer();
    const before = Date.now();
    const res = await SELF.fetch(ticketRequest(player));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'leaseS', 'mode', 'renewS', 'ticket']);
    expect(body).toMatchObject({ mode: 'ws', renewS: 180, leaseS: 240 });
    expect(body.ticket).toMatch(TICKET_RE);
    expect(body.expiresAt).toBeGreaterThanOrEqual(before + 30_000);
    expect(body.expiresAt).toBeLessThanOrEqual(Date.now() + 30_000);
    const claims = await verifyLiveTicket(env.TOKEN_SECRET, body.ticket, Date.now());
    expect(claims).toMatchObject({ playerId: player.playerId, deviceId: player.deviceId, exp: body.expiresAt });
    // Every ticket has its own nonce.
    const again = await (await SELF.fetch(ticketRequest(player))).json();
    expect((await verifyLiveTicket(env.TOKEN_SECRET, again.ticket, Date.now())).nonce).not.toBe(claims.nonce);
  });

  it('needs a signed-in device and refuses a banned player', async () => {
    expect((await call(null, 'POST', '/live/ticket')).body).toEqual({ error: 'bad_auth' });
    const player = await newPlayer();
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(player.playerId).run();
    const res = await call(player, 'POST', '/live/ticket');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'banned' });
  });

  it('is limited to six a minute per device (RL_LIVE)', async () => {
    const player = await newPlayer();
    const other = await secondDevice(player);
    const statuses = [];
    for (let i = 0; i < 8; i += 1) statuses.push((await call(player, 'POST', '/live/ticket')).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429, 429]);
    // The limit is per device: the player's other device is not held back.
    expect((await call(other, 'POST', '/live/ticket')).status).toBe(200);
  });

  it('LIVE_MODE poll and off answer the mode alone, with no ticket', async () => {
    const player = await newPlayer();
    for (const mode of ['poll', 'off']) {
      const res = await liveTicketRoute(ticketRequest(player), { ...env, LIVE_MODE: mode });
      expect(res.status, mode).toBe(200);
      expect(await res.text(), mode).toBe(JSON.stringify({ mode }));
    }
  });

  it('reads the settings from the Worker variables; an unknown mode turns live off', () => {
    expect(liveSettings({})).toEqual({ mode: 'ws', leaseS: 240, renewS: 180 });
    expect(liveSettings({ LIVE_MODE: 'poll', LIVE_LEASE_S: '660', LIVE_RENEW_S: '600' })).toEqual({ mode: 'poll', leaseS: 660, renewS: 600 });
    expect(liveSettings({ LIVE_MODE: 'websocket' }).mode).toBe('off');
    // A renewal that is not shorter than the lease would make everyone flicker: the defaults are used.
    expect(liveSettings({ LIVE_LEASE_S: '100', LIVE_RENEW_S: '100' })).toMatchObject({ leaseS: 240, renewS: 180 });
    expect(liveSettings({ LIVE_LEASE_S: 'soon', LIVE_RENEW_S: '-5' })).toMatchObject({ leaseS: 240, renewS: 180 });
  });

  it('a missing TOKEN_SECRET is a 500, not a ticket signed with nothing', async () => {
    const player = await newPlayer();
    const res = await liveTicketRoute(ticketRequest(player), { ...env, TOKEN_SECRET: undefined });
    expect(res.status).toBe(500);
    expect(await verifyLiveTicket(undefined, await ticketFor(player), Date.now())).toBeNull();
  });
});

describe('GET /live/ws handshake', () => {
  it('a ticket from the route opens a socket; the answer names sd-live and never the ticket', async () => {
    const player = await newPlayer();
    const { ticket } = (await call(player, 'POST', '/live/ticket')).body;
    const socket = await connect(player, ticket);
    expect(socket.status).toBe(101);
    expect(socket.res.headers.get('Sec-WebSocket-Protocol')).toBe(LIVE_PROTOCOL);
    expect([...socket.res.headers].flat().join(' ')).not.toContain(ticket);
    expect(JSON.stringify(socket.frames)).not.toContain(ticket);
    expect(socket.hello).toMatchObject({ type: 'hello', mode: 'ws', renewS: 180, leaseS: 240, invites: [], outgoing: [], friends: [] });
    expect(Object.keys(socket.hello).sort()).toEqual(['friends', 'invites', 'leaseS', 'mode', 'outgoing', 'renewS', 'serverTime', 'type']);
  });

  it('refuses a missing, wrong, reordered or extra protocol value without upgrading', async () => {
    const player = await newPlayer();
    const ticket = await ticketFor(player);
    const bad = [null, '', LIVE_PROTOCOL, ticket, `${LIVE_PROTOCOL}, live1.wrong`, `other, ${ticket}`, `${ticket}, ${LIVE_PROTOCOL}`, `${LIVE_PROTOCOL}, ${ticket}, extra`];
    for (const protocols of bad) {
      const headers = { Upgrade: 'websocket' };
      if (protocols !== null) headers['Sec-WebSocket-Protocol'] = protocols;
      const res = await SELF.fetch(WS_URL, { headers });
      expect(res.status, String(protocols)).toBe(401);
      expect(await res.json(), String(protocols)).toEqual({ error: 'bad_ticket' });
      expect(res.webSocket, String(protocols)).toBeFalsy();
    }
    // None of those used the ticket up.
    expect((await connect(player, ticket)).status).toBe(101);
  });

  it('refuses any query string and a plain GET, and never repeats the ticket', async () => {
    const player = await newPlayer();
    const ticket = await ticketFor(player);
    const withQuery = await SELF.fetch(upgrade(ticket, `${WS_URL}?ticket=${ticket}`));
    expect(withQuery.status).toBe(400);
    const text = await withQuery.text();
    expect(text).toBe(JSON.stringify({ error: 'no_query' }));
    const plain = await SELF.fetch(WS_URL, { headers: { 'Sec-WebSocket-Protocol': `${LIVE_PROTOCOL}, ${ticket}` } });
    expect(plain.status).toBe(426);
    expect(`${await plain.text()} ${[...plain.headers].flat().join(' ')}`).not.toContain(ticket);
  });

  it('refuses an expired ticket, a forged signature and a ticket signed for someone else', async () => {
    const [player, other] = [await newPlayer(), await newPlayer()];
    const expired = await ticketFor(player, { exp: Date.now() - 1 });
    const wrongKey = await ticketFor(player, { secret: 'not-the-secret' });
    const good = await ticketFor(player);
    // The same signature moved onto another player's id.
    const moved = good.replace(player.playerId, other.playerId);
    for (const ticket of [expired, wrongKey, moved, `${good.slice(0, -1)}${good.endsWith('A') ? 'B' : 'A'}`]) {
      const res = await SELF.fetch(upgrade(ticket));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'bad_ticket' });
    }
    // A ticket runs out by the clock: good now, refused 30 seconds later.
    const later = await liveSocketRoute(upgrade(good), env, Date.now() + 30_001);
    expect(later.status).toBe(401);
  });

  it('LIVE_MODE off and poll refuse the socket before anything else', async () => {
    const player = await newPlayer();
    const ticket = await ticketFor(player);
    for (const mode of ['off', 'poll']) {
      const res = await liveSocketRoute(upgrade(ticket), { ...env, LIVE_MODE: mode });
      expect(res.status, mode).toBe(503);
      expect(await res.json(), mode).toEqual({ error: 'live_off' });
    }
  });
});

describe('a ticket opens one socket', () => {
  it('refuses the same ticket a second time', async () => {
    const player = await newPlayer();
    const first = await connect(player);
    const replay = await SELF.fetch(upgrade(first.ticket));
    expect(replay.status).toBe(401);
    expect(await replay.json()).toEqual({ error: 'bad_ticket' });
    expect(replay.webSocket).toBeFalsy();
  });

  it('still refuses it after the hub object is restarted (a fresh object over the same storage)', async () => {
    const player = await newPlayer();
    const first = await connect(player);
    const unused = await ticketFor(player);
    await inHub(player, async (hub) => {
      const restarted = new PlayerHub(hub.ctx, hub.env);
      const replay = await restarted.fetch(upgrade(first.ticket));
      expect(replay.status).toBe(401);
      expect(await replay.json()).toEqual({ error: 'bad_ticket' });
      // The restarted object is a working hub: a ticket that was never used still opens a socket.
      const fresh = await restarted.fetch(upgrade(unused));
      expect(fresh.status).toBe(101);
      fresh.webSocket.accept();
      fresh.webSocket.close(1000, 'done');
    });
  });

  it('keeps unexpired nonces in ONE storage key and prunes the old ones in the same write', async () => {
    const player = await newPlayer();
    const now = Date.now();
    await inHub(player, (hub) => hub.ctx.storage.put('nonces', { 'old-nonce-that-ran-out': now - 5, 'nonce-still-running-1': now + 20_000 }));
    await connect(player);
    await inHub(player, async (hub) => {
      const all = await hub.ctx.storage.list();
      expect([...all.keys()]).toEqual(['nonces']);
      const nonces = all.get('nonces');
      expect(Object.keys(nonces)).toHaveLength(2);
      expect(nonces['old-nonce-that-ran-out']).toBeUndefined();
      expect(nonces['nonce-still-running-1']).toBe(now + 20_000);
    });
  });

  it('the hub checks the ticket itself, and refuses a device that is gone since the ticket was made', async () => {
    const player = await newPlayer();
    const second = await secondDevice(player);
    const ticket = await ticketFor(second);
    await env.DB.prepare('delete from devices where id = ?').bind(second.deviceId).run();
    const res = await SELF.fetch(upgrade(ticket));
    expect(res.status).toBe(401);
    await inHub(player, async (hub) => {
      const forged = await hub.fetch(upgrade(await ticketFor(player, { secret: 'not-the-secret' })));
      expect(forged.status).toBe(401);
      expect((await hub.fetch(new Request(WS_URL))).status).toBe(426);
    });
  });
});
