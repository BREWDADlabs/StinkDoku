import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';

async function createRoom() {
  const res = await SELF.fetch(`${BASE}/h2h/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  return res.json();
}

describe('head-to-head room skeleton', () => {
  it('POST /h2h/rooms creates an initialised room with a valid code', async () => {
    const res = await SELF.fetch(`${BASE}/h2h/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n: 6 }),
    });
    expect(res.status).toBe(200);
    const { roomCode } = await res.json();
    expect(roomCode).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    const info = await env.ROOM.get(env.ROOM.idFromName(roomCode)).info();
    expect(info).toMatchObject({ initialized: true, phase: 'lobby', n: 6 });
  });

  it('unknown or invalid room codes return 404 no_room', async () => {
    const unknown = await SELF.fetch(`${BASE}/h2h/rooms/ZZZZZZ/ws`, { headers: { Upgrade: 'websocket' } });
    expect(unknown.status).toBe(404);
    expect((await unknown.json()).error).toBe('no_room');
    const invalid = await SELF.fetch(`${BASE}/h2h/rooms/ABC/ws`, { headers: { Upgrade: 'websocket' } });
    expect(invalid.status).toBe(404);
  });

  it('the room replies pong to ping (hibernation message handler)', async () => {
    const { roomCode } = await createRoom();
    const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
    await runInDurableObject(stub, async (instance) => {
      const sent = [];
      const ws = { send: (m) => sent.push(m), close: () => {} };
      await instance.webSocketMessage(ws, JSON.stringify({ type: 'ping', t: 42 }));
      expect(JSON.parse(sent[0])).toEqual({ type: 'pong', t: 42 });
      await instance.webSocketMessage(ws, 'not json');
      expect(JSON.parse(sent[1])).toEqual({ type: 'error', code: 'bad_message' });
    });
  });

  it('a websocket upgrade to an initialised room returns 101 and echoes pong', async () => {
    const { roomCode } = await createRoom();
    const res = await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } });
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeTruthy();
    res.webSocket.accept();
    const got = await new Promise((resolve) => {
      res.webSocket.addEventListener('message', (event) => resolve(event.data), { once: true });
      res.webSocket.send(JSON.stringify({ type: 'ping', t: 7 }));
    });
    expect(JSON.parse(got)).toEqual({ type: 'pong', t: 7 });
  });
});

async function openSocket(roomCode) {
  const res = await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } });
  if (res.status !== 101) throw new Error(`upgrade failed: ${res.status}`);
  const ws = res.webSocket;
  ws.accept();
  return ws;
}

function nextMessage(ws, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', onMessage);
      reject(new Error(`timeout waiting for ${type || 'any'}`));
    }, 3000);
    function onMessage(event) {
      const data = JSON.parse(event.data);
      if (!type || data.type === type) {
        clearTimeout(timer);
        ws.removeEventListener('message', onMessage);
        resolve(data);
      }
    }
    ws.addEventListener('message', onMessage);
  });
}

describe('head-to-head join by code', () => {
  it('two devices take p1/p2 and a third is refused with room_full', async () => {
    const { roomCode } = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const c = await createDevice(env, 'Zippy Twinkletooth 99');

    const ws1 = await openSocket(roomCode);
    ws1.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
    const welcome1 = await nextMessage(ws1, 'welcome');
    expect(welcome1.you.slot).toBe('p1');
    expect(welcome1.roomCode).toBe(roomCode);

    const ws2 = await openSocket(roomCode);
    ws2.send(JSON.stringify({ type: 'hello', deviceId: b.deviceId, deviceKey: b.deviceKey }));
    const welcome2 = await nextMessage(ws2, 'welcome');
    expect(welcome2.you.slot).toBe('p2');
    expect(welcome2.players.map((p) => p.slot).sort()).toEqual(['p1', 'p2']);

    const ws3 = await openSocket(roomCode);
    ws3.send(JSON.stringify({ type: 'hello', deviceId: c.deviceId, deviceKey: c.deviceKey }));
    expect((await nextMessage(ws3)).type).toBe('room_full');
  });

  it('rejects a bad device key with bad_auth', async () => {
    const { roomCode } = await createRoom();
    const ws = await openSocket(roomCode);
    ws.send(JSON.stringify({ type: 'hello', deviceId: 'nope', deviceKey: 'nope' }));
    expect(await nextMessage(ws)).toMatchObject({ type: 'error', code: 'bad_auth' });
  });

  it('reconnect with the same device keeps its slot', async () => {
    const { roomCode } = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');

    const ws1 = await openSocket(roomCode);
    ws1.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
    expect((await nextMessage(ws1, 'welcome')).you.slot).toBe('p1');

    const ws2 = await openSocket(roomCode);
    ws2.send(JSON.stringify({ type: 'hello', deviceId: b.deviceId, deviceKey: b.deviceKey }));
    expect((await nextMessage(ws2, 'welcome')).you.slot).toBe('p2');

    const ws3 = await openSocket(roomCode);
    ws3.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
    expect((await nextMessage(ws3, 'welcome')).you.slot).toBe('p1');
  });
});
