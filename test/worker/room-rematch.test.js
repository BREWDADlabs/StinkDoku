import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';

async function createRoom() {
  return SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json());
}
async function openSocket(roomCode) {
  const res = await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } });
  if (res.status !== 101) throw new Error(`upgrade failed: ${res.status}`);
  const ws = res.webSocket;
  ws.accept();
  return ws;
}
function nextMessage(ws, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error(`timeout waiting for ${type || 'any'}`)); }, 3000);
    function onMessage(event) {
      const data = JSON.parse(event.data);
      if (!type || data.type === type) { clearTimeout(timer); ws.removeEventListener('message', onMessage); resolve(data); }
    }
    ws.addEventListener('message', onMessage);
  });
}
async function joinTwo(roomCode) {
  const a = await createDevice(env, 'Puffy Snortwing 42');
  const b = await createDevice(env, 'Snorty Chompsnout 11');
  const ws1 = await openSocket(roomCode);
  const w1 = nextMessage(ws1, 'welcome');
  ws1.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
  await w1;
  const ws2 = await openSocket(roomCode);
  const w2 = nextMessage(ws2, 'welcome');
  ws2.send(JSON.stringify({ type: 'hello', deviceId: b.deviceId, deviceKey: b.deviceKey }));
  await w2;
  return { a, b, ws1, ws2 };
}
function expireStart(stub) {
  return runInDurableObject(stub, async (instance) => {
    const state = await instance.ctx.storage.get('state');
    state.deadlines.start = Date.now() - 1;
    await instance.ctx.storage.put('state', state);
  });
}
const stateOf = (stub) => runInDurableObject(stub, async (instance) => instance.ctx.storage.get('state'));

async function startMatch(roomCode, ws1, ws2) {
  const c1 = nextMessage(ws1, 'countdown');
  const c2 = nextMessage(ws2, 'countdown');
  ws1.send(JSON.stringify({ type: 'ready' }));
  ws2.send(JSON.stringify({ type: 'ready' }));
  await c1;
  await c2;
  const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
  const s1 = nextMessage(ws1, 'start');
  await expireStart(stub);
  await runDurableObjectAlarm(stub);
  await s1;
  return stub;
}

async function forfeit(ws1, ws2) {
  const over = nextMessage(ws1, 'game_over');
  ws2.send(JSON.stringify({ type: 'forfeit' }));
  await over;
}

async function rematchAndStart(stub, ws1, ws2) {
  const c1 = nextMessage(ws1, 'countdown');
  ws1.send(JSON.stringify({ type: 'rematch' }));
  ws2.send(JSON.stringify({ type: 'rematch' }));
  const countdown = await c1;
  const s1 = nextMessage(ws1, 'start');
  await expireStart(stub);
  await runDurableObjectAlarm(stub);
  await s1;
  return countdown;
}

describe('head-to-head rematch', () => {
  it('two rematches in a row produce different boards and bump matchNo', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    const first = await stateOf(stub);

    await forfeit(ws1, ws2);
    const second = await rematchAndStart(stub, ws1, ws2);
    expect(second.regions).not.toEqual(first.regions);
    expect(second.n).toBe(6);

    await forfeit(ws1, ws2);
    const third = await rematchAndStart(stub, ws1, ws2);
    expect(third.regions).not.toEqual(second.regions);

    const finalState = await stateOf(stub);
    expect(finalState.matchNo).toBe(2);
    expect(finalState.phase).toBe('playing');
  });

  it('a single rematch vote does not restart the match', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    await forfeit(ws1, ws2);
    ws1.send(JSON.stringify({ type: 'rematch' }));
    await new Promise((r) => setTimeout(r, 50));
    expect((await stateOf(stub)).phase).toBe('finished');
  });
});
