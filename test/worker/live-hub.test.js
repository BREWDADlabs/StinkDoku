import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import hubSource from '../../src/worker/hub.js?raw';
import { PlayerHub } from '../../src/worker/index.js';
import { visibleStates } from '../../src/worker/visibility.js';
import { befriend, call, challenge, listOf, newPlayer, pair, secondDevice, send, setSwitches } from './invite-kit.js';
import { connect, hangUp, hubOf, idle, inHub, leaseOf, socketCount, spyD1, until } from './live-kit.js';

// The PlayerHub's sockets, lease and pushes (docs/FRIENDS_PROTOCOL.md section 6).
const LEASE_MS = 240_000;
const serverSocket = (hub, device) => hub.ctx.getWebSockets().find((ws) => ws.deserializeAttachment().deviceId === device.deviceId);
const zeroLeaseWrites = (spy) => spy.matching(/insert into presence/).length;

describe('hello and pushes', () => {
  it('an invitation created while the recipient has no socket is in the next hello', async () => {
    const { challenger, recipient } = await pair();
    const code = (await challenge(challenger, recipient)).body.roomCode;
    const lists = (await listOf(recipient)).body;
    const socket = await connect(recipient);
    expect(socket.hello.invites).toEqual(lists.challenges);
    expect(socket.hello.invites.map((invite) => invite.roomCode)).toEqual([code]);
    // The challenger's own hello carries the same `outgoing` as GET /friends/challenges.
    const mine = await connect(challenger);
    expect(mine.hello.outgoing).toEqual((await listOf(challenger)).body.outgoing);
    expect(mine.hello.outgoing[0]).toMatchObject({ roomCode: code, status: 'sent' });
  });

  it('the invitation routes deliver invite, invite_status and invite_gone frames to live sockets', async () => {
    const { challenger, recipient } = await pair();
    await setSwitches(recipient, { showOnline: true });
    const [host, guest] = [await connect(challenger), await connect(recipient)];
    const code = (await challenge(challenger, recipient)).body.roomCode;
    const [invite] = await guest.waitFor('invite');
    expect(invite.invite).toEqual((await listOf(recipient)).body.challenges[0]);
    await send(recipient, 'shown', code);
    expect(await host.waitFor('invite_status')).toEqual([{ type: 'invite_status', roomCode: code, status: 'shown' }]);
    await send(recipient, 'decline', code);
    expect(await guest.waitFor('invite_gone')).toEqual([{ type: 'invite_gone', roomCode: code, state: 'declined' }]);
    expect((await host.waitFor('invite_status', 2))[1]).toEqual({ type: 'invite_status', roomCode: code, status: 'declined' });
  });

  it('two devices of one player both receive a push, and presence stays on until the second closes', async () => {
    const { challenger, recipient } = await pair();
    const other = await secondDevice(recipient);
    const [first, second] = [await connect(recipient), await connect(other)];
    expect(await socketCount(recipient)).toBe(2);
    await challenge(challenger, recipient);
    await Promise.all([first.waitFor('invite'), second.waitFor('invite')]);
    expect(first.ofType('invite')).toEqual(second.ofType('invite'));

    const spy = spyD1();
    try {
      await hangUp(recipient, first, 1);
      expect(zeroLeaseWrites(spy)).toBe(0); // one device left: nothing is written
      expect(await leaseOf(recipient)).toBeGreaterThan(Date.now());
      await hangUp(recipient, second, 0);
      expect(zeroLeaseWrites(spy)).toBe(1);
      expect(await leaseOf(recipient)).toBe(0);
    } finally {
      spy.restore();
    }
  });

  it('push answers nothing, whether the player is connected or not', async () => {
    const [connected, absent] = [await newPlayer(), await newPlayer()];
    const socket = await connect(connected);
    expect(await hubOf(connected).push({ type: 'invite_gone', roomCode: 'ABC234', state: 'canceled' })).toBeUndefined();
    expect(await hubOf(absent).push({ type: 'invite_gone', roomCode: 'ABC234', state: 'canceled' })).toBeUndefined();
    await socket.waitFor('invite_gone');
    for (const method of ['closeAll', 'reconnect']) expect(await hubOf(absent)[method]()).toBeUndefined();
    expect(await hubOf(absent).dropDevice(absent.deviceId)).toBeUndefined();
    expect(await hubOf(absent).friendChanged(absent.playerId)).toBeUndefined();
  });
});

describe('the presence lease', () => {
  it('is written when a socket opens, for a hidden player too, and is 0 after the last close', async () => {
    const player = await newPlayer(); // hidden by default
    expect(await leaseOf(player)).toBeNull();
    const before = Date.now();
    const socket = await connect(player);
    const lease = await leaseOf(player);
    expect(lease).toBeGreaterThanOrEqual(before + LEASE_MS);
    expect(lease).toBeLessThanOrEqual(Date.now() + LEASE_MS);
    await hangUp(player, socket);
    expect(await leaseOf(player)).toBe(0);
  });

  it('a reconnect that overlaps the old socket never writes lease 0', async () => {
    const player = await newPlayer();
    const old = await connect(player);
    const spy = spyD1();
    try {
      const fresh = await connect(player); // the new socket opens first
      await hangUp(player, old, 1); // then the old one goes
      // One lease statement ran (the new socket's open); the close of the old socket wrote nothing.
      expect(zeroLeaseWrites(spy)).toBe(1);
      expect(await leaseOf(player)).toBeGreaterThan(Date.now());
      expect(fresh.closed()).toBeNull();
      // Once more, and then the very last socket goes.
      const third = await connect(player);
      await hangUp(player, fresh, 1);
      await hangUp(player, third, 0);
      expect(zeroLeaseWrites(spy)).toBe(3); // two opens, and one 0 for the very last close
      expect(await leaseOf(player)).toBe(0);
    } finally {
      spy.restore();
    }
  });

  it('renew extends the lease; a second renew inside half a period is ignored', async () => {
    const player = await newPlayer();
    const socket = await connect(player);
    const opened = await leaseOf(player);
    const later = Date.now() + 180_000;
    await inHub(player, (hub) => hub.renew(serverSocket(hub, player), later));
    expect(await leaseOf(player)).toBe(later + LEASE_MS);
    expect(await leaseOf(player)).toBeGreaterThan(opened);
    const spy = spyD1();
    try {
      await inHub(player, (hub) => hub.renew(serverSocket(hub, player), later + 60_000));
      expect(spy.sql).toEqual([]);
      // The real message does the same through the socket (the clock here is before the next period).
      socket.ws.send(JSON.stringify({ type: 'renew' }));
      socket.ws.send('{"type":"unknown"}');
      socket.ws.send('not json');
      socket.ws.send(JSON.stringify({ type: 'renew', pad: 'x'.repeat(5000) }));
      await idle(player);
      expect(spy.sql).toEqual([]);
    } finally {
      spy.restore();
    }
    expect(await leaseOf(player)).toBe(later + LEASE_MS);
    expect(socket.closed()).toBeNull();
  });

  it('a renew message from the client is acted on once the period has passed', async () => {
    const player = await newPlayer();
    const socket = await connect(player);
    const later = Date.now() + 181_000;
    await inHub(player, (hub) => { hub.env = { ...hub.env, NOW_OVERRIDE: String(later) }; });
    socket.ws.send(JSON.stringify({ type: 'renew' }));
    await until(async () => (await leaseOf(player)) === later + LEASE_MS);
    expect(socket.frames).toHaveLength(1); // no reply to renew
  });

  it('with no renew the lease simply runs out: nothing is written and nothing is scheduled', async () => {
    const [viewer, player] = [await newPlayer(), await newPlayer()];
    await befriend(viewer, player);
    await setSwitches(player, { showOnline: true });
    await connect(player); // the socket stays open and silent, as after a silent network loss
    const lease = await leaseOf(player);
    expect((await visibleStates(env, viewer.playerId, lease - 1)).get(player.playerId)).toBe('online');
    expect((await visibleStates(env, viewer.playerId, lease)).get(player.playerId)).toBeUndefined();
    expect(await leaseOf(player)).toBe(lease);
    expect(await inHub(player, (hub) => hub.ctx.storage.getAlarm())).toBeNull();
  });
});

describe('sibling sockets', () => {
  it('a sibling silent for over 60 s is closed with 4008 on the next renew; one that pinged stays', async () => {
    const player = await newPlayer();
    const [silentDevice, pingingDevice, newDevice] = [await secondDevice(player), await secondDevice(player), await secondDevice(player)];
    const renewer = await connect(player);
    const [silent, pinging, recent] = [await connect(silentDevice), await connect(pingingDevice), await connect(newDevice)];
    const now = Date.now();
    // Two sockets were opened two minutes ago (and the renewing one three minutes ago). One of the two has pinged since.
    await inHub(player, (hub) => {
      for (const device of [silentDevice, pingingDevice, player]) {
        const ws = serverSocket(hub, device);
        ws.serializeAttachment({ ...ws.deserializeAttachment(), openedAt: now - 120_000, renewedAt: now - 180_000 });
      }
    });
    pinging.ws.send('ping');
    await until(() => pinging.frames.includes('pong'));
    await inHub(player, (hub) => hub.renew(serverSocket(hub, player), Date.now()));
    expect(await silent.waitClosed()).toMatchObject({ code: 4008 });
    expect(await socketCount(player)).toBe(3);
    expect([renewer.closed(), pinging.closed(), recent.closed()]).toEqual([null, null, null]);
    expect(await leaseOf(player)).toBeGreaterThan(now);
  });

  it('ping is answered by the runtime auto-response, which also records when the socket was last heard', async () => {
    const player = await newPlayer();
    const socket = await connect(player);
    await inHub(player, (hub) => {
      const pair = hub.ctx.getWebSocketAutoResponse();
      expect([pair.request, pair.response]).toEqual(['ping', 'pong']);
      expect(hub.ctx.getWebSocketAutoResponseTimestamp(serverSocket(hub, player))).toBeNull();
    });
    const before = Date.now();
    socket.ws.send('ping');
    await until(() => socket.frames.includes('pong'));
    await inHub(player, (hub) => {
      expect(hub.lastHeard(serverSocket(hub, player))).toBeGreaterThanOrEqual(before);
    });
  });
});

describe('the hub never sets an alarm', () => {
  it('has no alarm handler and its source never names one', () => {
    expect(PlayerHub.prototype.alarm).toBeUndefined();
    expect(hubSource).not.toMatch(/setAlarm|setTimeout|setInterval|\balarm\s*\(/);
  });

  it('a whole life of a hub (open, push, renew, friend change, close, every RPC) calls setAlarm zero times', async () => {
    const { challenger, recipient } = await pair();
    await setSwitches(recipient, { showOnline: true });
    const calls = { setAlarm: 0, put: 0, get: 0, other: [] };
    // Wraps the object's storage before anything happens, so every storage call is seen.
    await inHub(recipient, (hub) => {
      const storage = hub.ctx.storage;
      const counting = new Proxy(storage, {
        get(target, prop) {
          const value = Reflect.get(target, prop);
          if (typeof value !== 'function') return value;
          return (...args) => {
            if (prop in calls && prop !== 'other') calls[prop] += 1;
            else calls.other.push(String(prop));
            return value.apply(target, args);
          };
        },
      });
      const ctx = hub.ctx;
      hub.ctx = new Proxy(ctx, {
        get(target, prop) {
          if (prop === 'storage') return counting;
          const value = Reflect.get(target, prop);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    const watcher = await connect(challenger);
    const otherDevice = await secondDevice(recipient);
    const first = await connect(recipient);
    await connect(otherDevice);
    await challenge(challenger, recipient);
    await first.waitFor('invite');
    await call(recipient, 'PUT', '/device/privacy', { showOnline: false });
    await call(recipient, 'PUT', '/device/privacy', { showOnline: true });
    await hubOf(recipient).friendChanged(recipient.playerId);
    await hubOf(recipient).dropDevice(otherDevice.deviceId);
    await inHub(recipient, (hub) => hub.renew(serverSocket(hub, recipient), Date.now() + 200_000));
    await hangUp(recipient, first, 0);
    const again = await connect(recipient);
    await hubOf(recipient).reconnect();
    await again.waitClosed();
    await connect(recipient);
    await hubOf(recipient).closeAll();
    await watcher.waitFor('friend');
    expect(calls.setAlarm).toBe(0);
    // Storage is touched once per connection and nowhere else: one read and one write of `nonces`.
    expect(calls).toEqual({ setAlarm: 0, put: 4, get: 4, other: [] });
    expect(await inHub(recipient, (hub) => hub.ctx.storage.getAlarm())).toBeNull();
  });
});
