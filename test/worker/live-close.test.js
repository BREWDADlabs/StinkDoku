import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { adminNicknameResetRoute } from '../../src/worker/admin.js';
import { BASE, befriend, call, newPlayer, secondDevice, setSwitches } from './invite-kit.js';
import { connect, inHub, leaseOf, socketCount, ticketFor, until } from './live-kit.js';

// A socket does not outlive its right to exist (docs/FRIENDS_PROTOCOL.md section 6,
// close codes). Deleted, unlinked, banned and merged devices are closed at once by the route that
// did it; the renewal check catches whatever a lost call missed.
const serverSocket = (hub, device) => hub.ctx.getWebSockets().find((ws) => ws.deserializeAttachment().deviceId === device.deviceId);
const renewLater = (player, device) => inHub(player, (hub) => hub.renew(serverSocket(hub, device), Date.now() + 181_000));

async function watchedBy(player) {
  const friend = await newPlayer();
  await befriend(friend, player);
  await setSwitches(player, { showOnline: true });
  return connect(friend);
}

describe('sockets are closed when the device loses its right to them', () => {
  it('delete my data closes every socket of the player with 4001 and tells friends', async () => {
    const player = await newPlayer();
    const watcher = await watchedBy(player);
    const [first, second] = [await connect(player), await connect(await secondDevice(player))];
    await watcher.waitFor('friend');
    const res = await call(player, 'DELETE', '/device');
    expect(res.body).toEqual({ deleted: true });
    expect(await first.waitClosed()).toMatchObject({ code: 4001 });
    expect(await second.waitClosed()).toMatchObject({ code: 4001 });
    expect(await socketCount(player)).toBe(0);
    expect((await watcher.waitFor('friend', 2))[1]).toEqual({ type: 'friend', id: player.playerId, state: null });
    // The presence row went with the player; a ticket made before the delete opens nothing.
    expect(await leaseOf(player)).toBeNull();
    expect((await connect(player, await ticketFor(player))).status).toBe(401);
  });

  it('unlinking a device closes that device with 4001 and leaves the others connected', async () => {
    const player = await newPlayer();
    const other = await secondDevice(player);
    const [kept, dropped] = [await connect(player), await connect(other)];
    const res = await call(player, 'DELETE', `/link/devices/${other.deviceId}`);
    expect(res.body).toEqual({ unlinked: true, self: false });
    expect(await dropped.waitClosed()).toMatchObject({ code: 4001 });
    expect(kept.closed()).toBeNull();
    expect(await socketCount(player)).toBe(1);
    expect(await leaseOf(player)).toBeGreaterThan(Date.now()); // a socket is left: no lease 0
  });

  it('a ban closes the player with 4001 and no new ticket is given', async () => {
    const player = await newPlayer();
    const watcher = await watchedBy(player);
    const socket = await connect(player);
    await watcher.waitFor('friend');
    const request = new Request(`${BASE}/admin/nicknames/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin' },
      body: JSON.stringify({ deviceId: player.deviceId, ban: true }),
    });
    const res = await adminNicknameResetRoute(request, { ...env, ADMIN_TOKEN: 'test-admin' });
    expect(await res.json()).toEqual({ reset: 1, banned: 1 });
    expect(await socket.waitClosed()).toMatchObject({ code: 4001 });
    expect(await leaseOf(player)).toBe(0);
    expect((await watcher.waitFor('friend', 2))[1]).toEqual({ type: 'friend', id: player.playerId, state: null });
    expect((await call(player, 'POST', '/live/ticket')).status).toBe(403);
    expect((await connect(player, await ticketFor(player))).status).toBe(401);
  });

  it('a merge sends reconnect, closes with 4003, and the new ticket leads to the surviving player', async () => {
    const [target, joining] = [await newPlayer(), await newPlayer()];
    const [staying, moving] = [await connect(target), await connect(joining)];
    const { code } = (await call(target, 'POST', '/link/code')).body;
    expect((await call(joining, 'POST', '/link/join', { code })).body).toMatchObject({ linked: true, deviceCount: 2 });
    expect(await moving.waitClosed()).toMatchObject({ code: 4003 });
    expect(moving.frames.at(-1)).toEqual({ type: 'reconnect' });
    expect(staying.closed()).toBeNull();
    expect(await socketCount(joining)).toBe(0);
    // The old ticket names a player that is gone. A fresh one names the target and opens on its hub.
    const { ticket } = (await call(joining, 'POST', '/live/ticket')).body;
    expect(ticket.split('.')[1]).toBe(target.playerId);
    const merged = { ...joining, playerId: target.playerId };
    expect((await connect(merged, ticket)).status).toBe(101);
    expect(await socketCount(target)).toBe(2);
  });
});

describe('renew checks the device again', () => {
  it('a device deleted behind the hub\'s back is closed with 4001 at its next renew', async () => {
    const player = await newPlayer();
    const other = await secondDevice(player);
    const [kept, stale] = [await connect(player), await connect(other)];
    await env.DB.prepare('delete from devices where id = ?').bind(other.deviceId).run();
    await renewLater(player, other);
    expect(await stale.waitClosed()).toMatchObject({ code: 4001 });
    expect(kept.closed()).toBeNull();
    expect(await leaseOf(player)).toBeGreaterThan(Date.now());
  });

  it('a device that now belongs to another player is closed with 4001, and the lease is cleared when it was the last', async () => {
    const [player, elsewhere] = [await newPlayer(), await newPlayer()];
    const socket = await connect(player);
    await env.DB.prepare('update devices set player_id = ? where id = ?').bind(elsewhere.playerId, player.deviceId).run();
    await renewLater(player, player);
    expect(await socket.waitClosed()).toMatchObject({ code: 4001 });
    expect(await leaseOf(player)).toBe(0);
  });

  it('a banned player is closed with 4001 at the next renew of each device', async () => {
    const player = await newPlayer();
    const socket = await connect(player);
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(player.playerId).run();
    await renewLater(player, player);
    expect(await socket.waitClosed()).toMatchObject({ code: 4001 });
    expect(await leaseOf(player)).toBe(0);
  });

  it('a device in good standing is not closed, and a D1 failure during the check closes nobody', async () => {
    const player = await newPlayer();
    const socket = await connect(player);
    await renewLater(player, player);
    await inHub(player, async (hub) => {
      const real = hub.env;
      hub.env = { ...real, DB: { prepare: () => { throw new Error('D1 is down'); } } };
      await hub.renew(serverSocket(hub, player), Date.now() + 400_000);
      hub.env = real;
    });
    await until(async () => (await socketCount(player)) === 1);
    expect(socket.closed()).toBeNull();
  });
});
