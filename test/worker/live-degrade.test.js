import { env, SELF, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { createChallengeRoute } from '../../src/worker/challenges.js';
import { liveSocketRoute, liveTicketRoute } from '../../src/worker/live.js';
import { budgetReset, budgetSnapshot, traceD1 } from '../../src/worker/budget.js';
import { BASE, befriend, call, newPlayer, pair, setSwitches } from './invite-kit.js';
import { QUOTA_TEXT, breakHubD1, brokenD1, connect, hangUp, idle, inHub, leaseOf, socketCount, ticketFor, upgrade } from './live-kit.js';

// What the server does when a free-tier limit is reached or a part of it is down (the list of
// failure behaviors and their tests is docs/RESOURCE_BUDGET.md section 10). One rule: a failure of
// the live features may not break anything else.
const serverSocket = (hub, device) => hub.ctx.getWebSockets().find((ws) => ws.deserializeAttachment().deviceId === device.deviceId);

describe('D1 write quota reached', () => {
  it('lease writes are skipped silently: the socket opens, renews, receives pushes and closes', async () => {
    const { challenger, recipient } = await pair();
    await setSwitches(recipient, { showOnline: true });
    const restore = await breakHubD1(recipient, /insert into presence/);
    const socket = await connect(recipient);
    expect(socket.status).toBe(101);
    expect(socket.hello.type).toBe('hello');
    expect(await leaseOf(recipient)).toBeNull(); // nothing was written, nothing failed
    await inHub(recipient, (hub) => hub.renew(serverSocket(hub, recipient), Date.now() + 181_000));
    const code = (await call(challenger, 'POST', '/h2h/challenge', { friendId: recipient.playerId })).body.roomCode;
    expect((await socket.waitFor('invite'))[0].invite.roomCode).toBe(code);
    expect(socket.closed()).toBeNull();
    await hangUp(recipient, socket, 0);
    expect(await leaseOf(recipient)).toBeNull();
    await restore();
    // The next connection writes its lease as usual.
    await connect(recipient);
    expect(await leaseOf(recipient)).toBeGreaterThan(Date.now());
  });

  it('creating a challenge answers 503 friends_resting, and room codes still work', async () => {
    const { challenger, recipient } = await pair();
    const request = new Request(`${BASE}/h2h/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Device ${challenger.deviceId}.${challenger.deviceKey}` },
      body: JSON.stringify({ friendId: recipient.playerId }),
    });
    const res = await createChallengeRoute(request, { ...env, DB: brokenD1(env.DB, /h2h_invites set state|insert into h2h_invites/) }, undefined);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'friends_resting' });
    const room = await SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(room.status).toBe(200);
    expect((await room.json()).roomCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(QUOTA_TEXT).toMatch(/free tier daily row write limit/);
  });
});

describe('sockets refused', () => {
  it('a hub that cannot be reached answers 503 live_unavailable, a plain refusal the client can back off from', async () => {
    const player = await newPlayer();
    const ticket = await ticketFor(player);
    const noHub = { ...env, HUB: { idFromName: () => 'id', get: () => ({ fetch: async () => { throw new Error('Exceeded allowed duration in Durable Objects free tier.'); } }) } };
    const res = await liveSocketRoute(upgrade(ticket), noHub);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'live_unavailable' });
    expect(res.webSocket).toBeFalsy();
    // The same through the Worker entry: an answer with a body, not the error page.
    const ctx = createExecutionContext();
    const viaWorker = await worker.fetch(upgrade(ticket), noHub, ctx);
    await waitOnExecutionContext(ctx);
    expect(viaWorker.status).toBe(503);
  });

  it('a hub that cannot read D1 refuses the socket with 503 instead of opening a useless one', async () => {
    const player = await newPlayer();
    const restore = await breakHubD1(player, /./);
    const res = await SELF.fetch(upgrade(await ticketFor(player)));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'live_unavailable' });
    expect(await socketCount(player)).toBe(0);
    await restore();
    expect((await connect(player)).status).toBe(101);
  });

  it('LIVE_MODE off: no ticket, no socket, and the rest of the API is untouched', async () => {
    const player = await newPlayer();
    const off = { ...env, LIVE_MODE: 'off' };
    const auth = { Authorization: `Device ${player.deviceId}.${player.deviceKey}` };
    const ticket = await liveTicketRoute(new Request(`${BASE}/live/ticket`, { method: 'POST', headers: auth }), off);
    expect(await ticket.json()).toEqual({ mode: 'off' });
    const socket = await liveSocketRoute(upgrade(await ticketFor(player)), off);
    expect(socket.status).toBe(503);
    expect(await socket.json()).toEqual({ error: 'live_off' });
    for (const path of ['/friends', '/friends/challenges', '/device']) {
      const ctx = createExecutionContext();
      const res = await worker.fetch(new Request(`${BASE}${path}`, { headers: auth }), off, ctx);
      await waitOnExecutionContext(ctx);
      expect(res.status, path).toBe(200);
    }
  });
});

describe('a reconnect storm', () => {
  it('100 players reconnecting at once are all served, and no lease is left wrong', async () => {
    const players = [];
    for (let i = 0; i < 100; i += 1) players.push(await newPlayer());
    const before = await Promise.all(players.map((player) => connect(player)));
    // Everyone opens a new socket at the same moment (a deploy dropped the old ones a moment later).
    const after = await Promise.all(players.map((player) => connect(player)));
    before.forEach((socket) => socket.ws.close(1000, 'bye'));
    expect(after.every((socket) => socket.status === 101 && socket.hello.type === 'hello')).toBe(true);
    for (const player of players) await idle(player);
    const counts = await Promise.all(players.map((player) => socketCount(player)));
    expect(counts.every((count) => count === 1)).toBe(true);
    const now = Date.now();
    const leases = await Promise.all(players.map((player) => leaseOf(player)));
    expect(leases.every((lease) => lease > now)).toBe(true);
    // Then everyone leaves: every lease is 0.
    after.forEach((socket) => socket.ws.close(1000, 'bye'));
    for (const player of players) {
      await inHub(player, async (hub) => {
        for (let i = 0; i < 200 && hub.live().length; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
        await hub.tail;
      });
    }
    expect((await Promise.all(players.map((player) => leaseOf(player)))).every((lease) => lease === 0)).toBe(true);
  });
});

describe('what a connection costs (the numbers in RESOURCE_BUDGET.md section 6)', () => {
  // Counts the rows D1 reports for the statements of one player's hub.
  async function measured(player, run) {
    let original;
    await inHub(player, (hub) => { original = hub.env; hub.env = { ...hub.env, DB: traceD1(hub.env.DB, 'fromObjects') }; });
    budgetReset();
    await run();
    await idle(player);
    const { statements, rowsRead, rowsWritten } = budgetSnapshot().d1;
    await inHub(player, (hub) => { hub.env = original; });
    budgetReset();
    return { statements, rowsRead, rowsWritten };
  }

  it('a hidden player with one friend: open, renew and last close', async () => {
    const [player, friend] = [await newPlayer(), await newPlayer()];
    await befriend(player, friend);
    await connect(friend);
    let socket;
    const open = await measured(player, async () => { socket = await connect(player); });
    const renew = await measured(player, () => inHub(player, (hub) => hub.renew(serverSocket(hub, player), Date.now() + 181_000)));
    const close = await measured(player, () => hangUp(player, socket, 0));
    const reopen = await measured(player, async () => { socket = await connect(player); });
    // The very first connection of a player inserts the presence row (the row and its key: 2 rows
    // written); every later one changes it (1).
    // Statements and rows written are exact. Rows read move by one with what else is in the tables
    // (measured: open 9 to 11, renew 5, last close 3), so they are held to a ceiling.
    const shape = ({ statements, rowsWritten }) => ({ statements, rowsWritten });
    expect({ open: shape(open), renew: shape(renew), close: shape(close), reopen: shape(reopen) }).toEqual({
      open: { statements: 5, rowsWritten: 2 },
      renew: { statements: 2, rowsWritten: 1 },
      close: { statements: 1, rowsWritten: 1 },
      reopen: { statements: 5, rowsWritten: 1 },
    });
    expect(Math.max(open.rowsRead, reopen.rowsRead)).toBeLessThanOrEqual(12);
    expect(renew.rowsRead).toBeLessThanOrEqual(6);
    expect(close.rowsRead).toBeLessThanOrEqual(4);
  });

  it('a visible player with one connected friend pays one more read statement on open and on last close', async () => {
    const [player, friend] = [await newPlayer(), await newPlayer()];
    await befriend(player, friend);
    await setSwitches(player, { showOnline: true });
    await connect(friend);
    let socket;
    const open = await measured(player, async () => { socket = await connect(player); });
    const close = await measured(player, () => hangUp(player, socket, 0));
    // Measured: open 13 to 14 rows read, last close 7.
    expect({ open: { statements: open.statements, rowsWritten: open.rowsWritten }, close: { statements: close.statements, rowsWritten: close.rowsWritten } }).toEqual({
      open: { statements: 6, rowsWritten: 2 },
      close: { statements: 2, rowsWritten: 1 },
    });
    expect(open.rowsRead).toBeLessThanOrEqual(16);
    expect(close.rowsRead).toBeLessThanOrEqual(8);
  });
});
