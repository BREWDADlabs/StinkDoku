import { env, SELF } from 'cloudflare:test';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { PlayerHub as PlayerHubBase, FANOUT_MAX } from '../../src/worker/hub.js';
import { visibleTo } from '../../src/worker/visibility.js';
import { BASE, befriend, call, newPlayer, secondDevice, setSwitches } from './invite-kit.js';
import { connect, hangUp, hubOf, idle, inHub, spyD1 } from './live-kit.js';

// `friend { id, state }` events (docs/FRIENDS_PROTOCOL.md sections 5 and 6). A visible
// player's changes reach the friends who hold a live lease; a hidden player's changes reach nobody
// and cost no D1 read of their own.
const AUDIENCE = /from players p join friends f on f\.friend_id = p\.id join presence/;
const LEASE = /^insert into presence/;
const settle = idle;

// Two friends. `watcher` is connected and sees what `subject` does.
async function watched({ visible }) {
  const [watcher, subject] = [await newPlayer(), await newPlayer()];
  await befriend(watcher, subject);
  if (visible) await setSwitches(subject, { showOnline: true });
  return { watcher, subject, eyes: await connect(watcher) };
}

// The subject sits down in a room (a row in active_rooms), then the room ends in its lobby.
async function joinRoom(player) {
  const { roomCode } = await (await SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  const ws = (await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } })).webSocket;
  ws.accept();
  const welcomed = new Promise((resolve) => ws.addEventListener('message', (event) => { if (JSON.parse(event.data).type === 'welcome') resolve(); }));
  ws.send(JSON.stringify({ type: 'hello', deviceId: player.deviceId, deviceKey: player.deviceKey }));
  await welcomed;
  return { roomCode, leave: () => env.ROOM.get(env.ROOM.idFromName(roomCode)).endForPlayer(player.playerId) };
}

afterEach(() => vi.restoreAllMocks());

describe('friend events of a visible player', () => {
  it('first open says online, a second device says nothing, and only the last close says null', async () => {
    const { watcher, subject, eyes } = await watched({ visible: true });
    const first = await connect(subject);
    expect(await eyes.waitFor('friend')).toEqual([{ type: 'friend', id: subject.playerId, state: 'online' }]);
    const second = await connect(await secondDevice(subject));
    await hangUp(subject, first, 1);
    expect(eyes.ofType('friend')).toHaveLength(1);
    await hangUp(subject, second, 0);
    expect((await eyes.waitFor('friend', 2))[1]).toEqual({ type: 'friend', id: subject.playerId, state: null });
    // A hello lists only the friends who have a state.
    expect((await connect(await secondDevice(watcher))).hello.friends).toEqual([]);
    await connect(subject);
    expect((await connect(await secondDevice(watcher))).hello.friends).toEqual([{ id: subject.playerId, state: 'online' }]);
  });

  it('a match start says match and its end says online again', async () => {
    const { subject, eyes } = await watched({ visible: true });
    await connect(subject);
    await eyes.waitFor('friend');
    const room = await joinRoom(subject);
    expect((await eyes.waitFor('friend', 2))[1]).toEqual({ type: 'friend', id: subject.playerId, state: 'match' });
    await room.leave();
    expect((await eyes.waitFor('friend', 3))[2]).toEqual({ type: 'friend', id: subject.playerId, state: 'online' });
  });

  it('switching "show online" off says null, on says online again, and saving the same value says nothing', async () => {
    const { subject, eyes } = await watched({ visible: true });
    await connect(subject);
    await eyes.waitFor('friend');
    expect((await call(subject, 'PUT', '/device/privacy', { showOnline: false })).body).toEqual({ showOnline: false, allowChallenges: true });
    expect((await eyes.waitFor('friend', 2))[1]).toEqual({ type: 'friend', id: subject.playerId, state: null });
    await call(subject, 'PUT', '/device/privacy', { showOnline: false });
    await call(subject, 'PUT', '/device/privacy', { allowChallenges: false });
    await call(subject, 'PUT', '/device/privacy', { showOnline: true });
    expect(await eyes.waitFor('friend', 3)).toHaveLength(3);
    expect(eyes.ofType('friend')[2]).toEqual({ type: 'friend', id: subject.playerId, state: 'online' });
    await call(subject, 'PUT', '/device/privacy', { showOnline: true });
    await settle(subject);
    expect(eyes.ofType('friend')).toHaveLength(3);
  });

  it('reaches only friends who hold a live lease, and at most 40 of them', async () => {
    const subject = await newPlayer();
    await setSwitches(subject, { showOnline: true });
    const now = Date.now();
    const statements = [];
    for (let i = 0; i < 46; i += 1) {
      const id = crypto.randomUUID();
      // 45 friends hold a live lease; one more let theirs run out.
      statements.push(
        env.DB.prepare('insert into players (id, nickname, created_at, streak, best_streak, banned) values (?, ?, 1, 0, 0, 0)').bind(id, `Crowd ${i}`),
        env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(id, subject.playerId),
        env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(subject.playerId, id),
        env.DB.prepare('insert into presence (player_id, lease_until) values (?, ?)').bind(id, i === 45 ? now - 1 : now + 100_000),
      );
    }
    await env.DB.batch(statements);
    const push = vi.spyOn(PlayerHubBase.prototype, 'push');
    await connect(subject);
    expect(FANOUT_MAX).toBe(40);
    expect(push).toHaveBeenCalledTimes(40);
    expect(push.mock.calls.every(([frame]) => JSON.stringify(frame) === JSON.stringify({ type: 'friend', id: subject.playerId, state: 'online' }))).toBe(true);
  });
});

describe('a hidden player causes zero friend events and zero extra D1 reads', () => {
  it('connect and disconnect: the same statements as any connection, no audience read, no push', async () => {
    const hidden = await watched({ visible: false });
    const shown = await watched({ visible: true });
    const push = vi.spyOn(PlayerHubBase.prototype, 'push');
    const runs = {};
    for (const [name, { subject }] of Object.entries({ hidden, shown })) {
      const spy = spyD1();
      try {
        const socket = await connect(subject);
        const opened = spy.sql.length;
        await hangUp(subject, socket, 0);
        runs[name] = { open: spy.sql.slice(0, opened), close: spy.sql.slice(opened) };
      } finally {
        spy.restore();
      }
    }
    // Hidden: the device check, the three hello reads and the lease write. On close: the lease write alone.
    expect(runs.hidden.open).toHaveLength(5);
    expect(runs.hidden.open.filter((sql) => LEASE.test(sql))).toHaveLength(1);
    expect(runs.hidden.close).toHaveLength(1);
    expect(runs.hidden.close[0]).toMatch(LEASE);
    expect([...runs.hidden.open, ...runs.hidden.close].some((sql) => AUDIENCE.test(sql))).toBe(false);
    // A visible player runs exactly one statement more each time: the read of who to tell.
    expect(runs.shown.open.filter((sql) => !AUDIENCE.test(sql))).toEqual(runs.hidden.open);
    expect(runs.shown.close.filter((sql) => !AUDIENCE.test(sql))).toEqual(runs.hidden.close);
    expect(runs.shown.open.filter((sql) => AUDIENCE.test(sql))).toHaveLength(1);
    expect(runs.shown.close.filter((sql) => AUDIENCE.test(sql))).toHaveLength(1);
    expect(hidden.eyes.ofType('friend')).toEqual([]);
    expect(shown.eyes.ofType('friend')).toHaveLength(2);
    expect(push.mock.calls.filter(([frame]) => frame.id === hidden.subject.playerId)).toEqual([]);
  });

  it('match start and end: the hub reads nothing and sends nothing', async () => {
    const { subject, eyes, watcher } = await watched({ visible: false });
    await connect(subject);
    const push = vi.spyOn(PlayerHubBase.prototype, 'push');
    const changed = vi.spyOn(PlayerHubBase.prototype, 'friendChanged');
    const spy = spyD1();
    try {
      const room = await joinRoom(subject);
      await room.leave();
      await hubOf(subject).friendChanged(subject.playerId);
      await settle(subject);
      expect(changed).toHaveBeenCalledTimes(3); // the room did tell the hub, twice, and the call above
      expect(spy.matching(AUDIENCE)).toEqual([]);
      expect(spy.matching(/presence|show_online/)).toEqual([]);
    } finally {
      spy.restore();
    }
    expect(push).not.toHaveBeenCalled();
    expect(eyes.ofType('friend')).toEqual([]);
    expect(await visibleTo(env, watcher.playerId, subject.playerId)).toBe(false);
  });

  it('a hub call alone, for a hidden player, prepares no D1 statement at all', async () => {
    const { subject } = await watched({ visible: false });
    await connect(subject);
    const spy = spyD1();
    try {
      await hubOf(subject).friendChanged(subject.playerId);
      await hubOf(subject).push({ type: 'invite_gone', roomCode: 'ABC234', state: 'canceled' });
      expect(spy.sql).toEqual([]);
    } finally {
      spy.restore();
    }
  });

  it('a stale "visible" flag in the hub still sends nothing: the read checks the real switch', async () => {
    const { subject, eyes } = await watched({ visible: false });
    await connect(subject);
    await inHub(subject, (hub) => hub.remember(true)); // as if a privacy change had not reached the hub
    await hubOf(subject).friendChanged(subject.playerId);
    await settle(subject);
    expect(eyes.ofType('friend')).toEqual([]);
  });
});
