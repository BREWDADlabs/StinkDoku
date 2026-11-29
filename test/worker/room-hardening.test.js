import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';

async function createRoom() {
  const res = await SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return (await res.json()).roomCode;
}

// A stand-in for a hibernatable WebSocket: records what the room sends and keeps the attachment.
function fakeSocket() {
  let attachment = { slot: null, deviceId: null };
  const sent = [];
  return {
    sent,
    send: (text) => sent.push(JSON.parse(text)),
    close: () => {},
    serializeAttachment: (value) => { attachment = value; },
    deserializeAttachment: () => attachment,
    of: (type) => sent.filter((m) => m.type === type),
  };
}

const hello = (device, extra = {}) => JSON.stringify({ type: 'hello', deviceId: device.deviceId, deviceKey: device.deviceKey, ...extra });
const roomStub = (code) => env.ROOM.get(env.ROOM.idFromName(code));

describe('head-to-head room hardening', () => {
  it('two players who say hello at the same moment get different slots', async () => {
    const code = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    await runInDurableObject(roomStub(code), async (instance) => {
      const wsA = fakeSocket();
      const wsB = fakeSocket();
      // Both messages are in flight together, as they are right after a quick match pairs two players.
      await Promise.all([instance.webSocketMessage(wsA, hello(a)), instance.webSocketMessage(wsB, hello(b))]);
      const slots = [wsA.of('welcome')[0].you.slot, wsB.of('welcome')[0].you.slot].sort();
      expect(slots).toEqual(['p1', 'p2']);
      const state = await instance.ctx.storage.get('state');
      expect(Object.keys(state.players).sort()).toEqual(['p1', 'p2']);
    });
  });

  it('shows the nickname saved on the server, never text sent in hello', async () => {
    const code = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    await runInDurableObject(roomStub(code), async (instance) => {
      const ws = fakeSocket();
      await instance.webSocketMessage(ws, hello(a, { nickname: '<img src=x onerror=alert(1)>' }));
      const welcome = ws.of('welcome')[0];
      expect(welcome.you.nickname).toBe('Puffy Snortwing 42');
      expect(welcome.players[0].nickname).toBe('Puffy Snortwing 42');
    });
  });

  it('records one match when two losing moves arrive together', async () => {
    const code = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    await runInDurableObject(roomStub(code), async (instance) => {
      const wsA = fakeSocket();
      const wsB = fakeSocket();
      await instance.webSocketMessage(wsA, hello(a));
      await instance.webSocketMessage(wsB, hello(b));
      await instance.webSocketMessage(wsA, JSON.stringify({ type: 'ready' }));
      await instance.webSocketMessage(wsB, JSON.stringify({ type: 'ready' }));
      const state = await instance.ctx.storage.get('state');
      state.phase = 'playing';
      state.startedAt = Date.now();
      state.deadlines = { match: Date.now() + 60_000 };
      await instance.ctx.storage.put('state', state);
      // Both players forfeit in the same instant: only the first may end the match.
      await Promise.all([
        instance.webSocketMessage(wsA, JSON.stringify({ type: 'forfeit' })),
        instance.webSocketMessage(wsB, JSON.stringify({ type: 'forfeit' })),
      ]);
    });
    const rows = await env.DB.prepare('select winner, reason from h2h_matches where room_code = ?').bind(code).all();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0].reason).toBe('forfeit');
  });
});

describe('quick match hardening', () => {
  it('pairs two players once when a third says hello while their room is being made', async () => {
    const stub = env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global'));
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const c = await createDevice(env, 'Zippy Twinkletooth 99');
    await runInDurableObject(stub, async (instance) => {
      const sockets = [fakeSocket(), fakeSocket(), fakeSocket()];
      // The matchmaker only looks at sockets the runtime knows, so hand it ours for this test.
      instance.queued = function queued() {
        return sockets
          .filter((s) => s.deserializeAttachment() && s.deserializeAttachment().deviceId)
          .sort((x, y) => (x.deserializeAttachment().queuedAt || 0) - (y.deserializeAttachment().queuedAt || 0));
      };
      await instance.webSocketMessage(sockets[0], hello(a));
      await Promise.all([instance.webSocketMessage(sockets[1], hello(b)), instance.webSocketMessage(sockets[2], hello(c))]);
      const matched = sockets.map((s) => s.of('matched'));
      expect(matched[0]).toHaveLength(1);
      expect(matched.flat()).toHaveLength(2);
      expect(new Set(matched.flat().map((m) => m.roomCode)).size).toBe(1);
    });
  });
});

describe('rejoining a room', () => {
  async function seated(code, a, b) {
    const sockets = { a: fakeSocket(), b: fakeSocket() };
    await runInDurableObject(roomStub(code), async (instance) => {
      await instance.webSocketMessage(sockets.a, hello(a));
      await instance.webSocketMessage(sockets.b, hello(b));
    });
    return sockets;
  }
  const rejoin = (code, device) => runInDurableObject(roomStub(code), async (instance) => {
    const ws = fakeSocket();
    await instance.webSocketMessage(ws, hello(device));
    return ws.sent;
  });

  it('in the lobby the board is not sent (no early look at the puzzle)', async () => {
    const code = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    await seated(code, a, b);
    const sent = await rejoin(code, a);
    expect(sent.map((m) => m.type)).toEqual(['welcome']);
    expect(JSON.stringify(sent)).not.toContain('regions');
  });

  it('during the countdown the player gets the countdown again, not a running board', async () => {
    const code = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const sockets = await seated(code, a, b);
    await runInDurableObject(roomStub(code), async (instance) => {
      await instance.webSocketMessage(sockets.a, JSON.stringify({ type: 'ready' }));
      await instance.webSocketMessage(sockets.b, JSON.stringify({ type: 'ready' }));
    });
    const sent = await rejoin(code, a);
    expect(sent.map((m) => m.type)).toEqual(['welcome', 'countdown']);
    expect(sent[1].startsAt).toBeGreaterThan(Date.now() - 1000);
  });

  it('in a running match the player gets the full board back', async () => {
    const code = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const sockets = await seated(code, a, b);
    await runInDurableObject(roomStub(code), async (instance) => {
      await instance.webSocketMessage(sockets.a, JSON.stringify({ type: 'ready' }));
      await instance.webSocketMessage(sockets.b, JSON.stringify({ type: 'ready' }));
      const state = await instance.ctx.storage.get('state');
      state.phase = 'playing'; state.startedAt = Date.now(); state.deadlines = { match: Date.now() + 60_000 };
      await instance.ctx.storage.put('state', state);
    });
    const sent = await rejoin(code, a);
    expect(sent.map((m) => m.type)).toEqual(['welcome', 'state']);
    expect(sent[1].regions).toBeTruthy();
  });
});
