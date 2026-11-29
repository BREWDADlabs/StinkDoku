import { env, SELF, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, it, expect, vi } from 'vitest';
import worker from '../../src/worker/index.js';
import { PlayerHub as PlayerHubBase } from '../../src/worker/hub.js';
import { liveSocketRoute } from '../../src/worker/live.js';
import { call, challenge, newPlayer, pair, secondDevice } from './invite-kit.js';
import { WS_URL, breakHubD1, connect, hangUp, hubOf, idle, inHub, ticketFor, upgrade } from './live-kit.js';

// The live ticket is a credential and must never be printed (docs/FRIENDS_PROTOCOL.md
// section 3.1). The Worker and every Durable Object run in this isolate and share one `console`,
// so a spy on each of its methods sees everything either of them prints.
function consoleMethods() {
  const names = new Set();
  for (let owner = console; owner && owner !== Object.prototype; owner = Object.getPrototypeOf(owner)) {
    for (const name of Object.getOwnPropertyNames(owner)) if (name !== 'constructor' && typeof console[name] === 'function') names.add(name);
  }
  return [...names];
}
const METHODS = consoleMethods();
const printed = [];
const tickets = [];

function spyOnConsole() {
  for (const name of METHODS) {
    vi.spyOn(console, name).mockImplementation((...args) => {
      printed.push(`${name}: ${args.map((arg) => (arg instanceof Error ? `${arg.stack}` : typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ')}`);
    });
  }
}

// Every piece of a ticket that would be a leak by itself: the whole text, its signature and its nonce.
function secretsOf(ticket) {
  const parts = ticket.split('.');
  return [ticket, parts[5], parts[4]];
}
async function fresh(device, options) {
  const ticket = await ticketFor(device, options);
  tickets.push(ticket);
  return ticket;
}
function expectNothingLeaked() {
  const all = printed.join('\n');
  for (const ticket of tickets) for (const secret of secretsOf(ticket)) expect(all).not.toContain(secret);
}
async function viaWorker(request, withEnv = env) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(request, withEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

afterEach(() => {
  vi.restoreAllMocks();
  printed.length = 0;
  tickets.length = 0;
});

describe('no ticket is ever printed', () => {
  it('spies on every console method there is', () => {
    expect(METHODS).toEqual(expect.arrayContaining(['log', 'info', 'warn', 'error', 'debug', 'trace']));
    spyOnConsole();
    console.error('seen');
    console.debug('also seen');
    expect(printed).toEqual(['error: seen', 'debug: also seen']);
  });

  it('through connects, pushes, renewals and closes', async () => {
    spyOnConsole();
    const { challenger, recipient } = await pair();
    const routeTicket = (await call(recipient, 'POST', '/live/ticket')).body.ticket;
    tickets.push(routeTicket);
    const first = await connect(recipient, routeTicket);
    const second = await connect(await secondDevice(recipient), await fresh(recipient));
    await challenge(challenger, recipient);
    await first.waitFor('invite');
    first.ws.send(JSON.stringify({ type: 'renew' }));
    first.ws.send('ping');
    await inHub(recipient, (hub) => hub.renew(hub.live()[0], Date.now() + 181_000));
    await hubOf(recipient).reconnect();
    await second.waitClosed();
    const again = await connect(recipient, await fresh(recipient));
    await hangUp(recipient, again, 0);
    expect(tickets).toHaveLength(3);
    expectNothingLeaked();
  });

  it('through every refusal: replayed, expired, forged, misplaced, in a query string, live switched off', async () => {
    spyOnConsole();
    const player = await newPlayer();
    const used = (await connect(player, await fresh(player))).ticket;
    const expired = await fresh(player, { exp: Date.now() - 1000 });
    const forged = await fresh(player, { secret: 'not-the-secret' });
    const good = await fresh(player);
    const requests = [
      upgrade(used), upgrade(expired), upgrade(forged),
      upgrade(good, `${WS_URL}?ticket=${good}`),
      new Request(WS_URL, { headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `${good}, sd-live` } }),
      new Request(WS_URL, { headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': good } }),
      new Request(WS_URL, { headers: { 'Sec-WebSocket-Protocol': `sd-live, ${good}` } }),
      new Request(`${WS_URL}/${good}`, { headers: { Upgrade: 'websocket' } }),
    ];
    const statuses = [];
    for (const request of requests) statuses.push((await SELF.fetch(request)).status);
    expect(statuses).toEqual([401, 401, 401, 400, 401, 401, 426, 404]);
    expect((await liveSocketRoute(upgrade(good), { ...env, LIVE_MODE: 'off' })).status).toBe(503);
    expectNothingLeaked();
  });

  it('through errors: a hub that throws, D1 failing inside the hub, and the Worker error boundary', async () => {
    spyOnConsole();
    const player = await newPlayer();
    // The hub cannot be reached: the route logs that it happened, and nothing of the request.
    const unreachable = { ...env, HUB: { idFromName: () => 'id', get: () => ({ fetch: async () => { throw new Error('hub is down'); } }) } };
    expect((await viaWorker(upgrade(await fresh(player)), unreachable)).status).toBe(503);
    expect(printed.some((line) => line.startsWith('error: live/ws: hub refused the socket'))).toBe(true);
    // The hub itself fails while opening the socket.
    const open = vi.spyOn(PlayerHubBase.prototype, 'open').mockImplementation(async () => { throw new Error('boom inside the hub'); });
    expect((await SELF.fetch(upgrade(await fresh(player)))).status).toBe(503);
    open.mockRestore();
    // D1 fails inside the hub, at connect and then at a renewal and a close.
    const restore = await breakHubD1(player, /devices/);
    expect((await SELF.fetch(upgrade(await fresh(player)))).status).toBe(503);
    await restore();
    const socket = await connect(player, await fresh(player));
    const broken = await breakHubD1(player, /./);
    await inHub(player, (hub) => hub.renew(hub.live()[0], Date.now() + 181_000));
    await hangUp(player, socket, 0);
    await broken();
    // A hub binding that throws at once is answered the same way.
    const before = printed.length;
    const failing = { ...env, HUB: { idFromName: () => { throw new Error('unexpected'); } } };
    expect((await viaWorker(upgrade(await fresh(player)), failing)).status).toBe(503);
    // An unexpected failure in the Worker itself reaches the error boundary, which logs the route and the error.
    const thrown = { ...env, DB: { prepare: () => { throw new Error('D1 exploded'); } } };
    const ticketRequest = new Request('https://example.com/api/v1/live/ticket', { method: 'POST', headers: { Authorization: `Device ${player.deviceId}.${player.deviceKey}` } });
    expect((await viaWorker(ticketRequest, thrown)).status).toBe(500);
    expect(printed.slice(before).some((line) => line.includes('unhandled POST /api/v1/live/ticket'))).toBe(true);
    await idle(player);
    expect(tickets).toHaveLength(5);
    expectNothingLeaked();
  });
});
