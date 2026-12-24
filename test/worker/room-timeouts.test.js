import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
async function startMatch(roomCode, ws1, ws2) {
  const c1 = nextMessage(ws1, 'countdown');
  const c2 = nextMessage(ws2, 'countdown');
  ws1.send(JSON.stringify({ type: 'ready' }));
  ws2.send(JSON.stringify({ type: 'ready' }));
  await c1;
  await c2;
  const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
  const s1 = nextMessage(ws1, 'start');
  const s2 = nextMessage(ws2, 'start');
  // runDurableObjectAlarm fires immediately, so move the deadline into the past.
  await runInDurableObject(stub, async (instance) => {
    const state = await instance.ctx.storage.get('state');
    state.deadlines.start = Date.now() - 1;
    await instance.ctx.storage.put('state', state);
  });
  await runDurableObjectAlarm(stub);
  await s1;
  await s2;
  return stub;
}
function setDeadline(stub, key, value) {
  return runInDurableObject(stub, async (instance) => {
    const state = await instance.ctx.storage.get('state');
    state.deadlines = state.deadlines || {};
    state.deadlines[key] = value;
    await instance.ctx.storage.put('state', state);
  });
}
const solutionOf = (stub) => runInDurableObject(stub, async (instance) => (await instance.ctx.storage.get('state')).solution);

describe('head-to-head disconnect / reconnect / forfeit / timeouts', () => {
  it('reconnect within the grace window gets a full `state` resync', async () => {
    const { roomCode } = await createRoom();
    const { b, ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    const solution = await solutionOf(stub);

    const okResult = nextMessage(ws1, 'mark_result');
    ws1.send(JSON.stringify({ type: 'mark', seq: 1, index: solution[0], mark: 2 }));
    await okResult;

    ws2.close(1000, 'bye');
    await sleep(60);

    const ws2b = await openSocket(roomCode);
    const welcome = nextMessage(ws2b, 'welcome');
    const resync = nextMessage(ws2b, 'state');
    ws2b.send(JSON.stringify({ type: 'hello', deviceId: b.deviceId, deviceKey: b.deviceKey }));
    const stateMessage = await resync;
    expect(stateMessage.phase).toBe('playing');
    expect(stateMessage.opponent.dragons).toBe(1);
    expect(stateMessage.yourMarks).toHaveLength(36);
    expect(stateMessage.deadline).toBeGreaterThan(Date.now());
    await welcome;
  });

  it('grace expiry hands the win to the connected player (disconnect)', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    ws2.close(1000, 'drop');
    await sleep(60);
    const over = nextMessage(ws1, 'game_over');
    await setDeadline(stub, 'grace', Date.now() - 1);
    await runInDurableObject(stub, async (instance) => { // the player's own time, which `grace` follows
      const state = await instance.ctx.storage.get('state');
      state.graceBy.p2 = Date.now() - 1;
      await instance.ctx.storage.put('state', state);
    });
    await runDurableObjectAlarm(stub);
    expect(await over).toMatchObject({ reason: 'disconnect', winner: 'p1' });
  });

  it('forfeit loses immediately', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    await startMatch(roomCode, ws1, ws2);
    const over = nextMessage(ws1, 'game_over');
    ws2.send(JSON.stringify({ type: 'forfeit' }));
    expect(await over).toMatchObject({ reason: 'forfeit', winner: 'p1' });
  });

  it('match timeout picks the winner by dragons (draw when equal)', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    const solution = await solutionOf(stub);
    const result = nextMessage(ws1, 'mark_result');
    ws1.send(JSON.stringify({ type: 'mark', seq: 1, index: solution[0], mark: 2 }));
    await result;

    const over = nextMessage(ws1, 'game_over');
    await setDeadline(stub, 'match', Date.now() - 1);
    await runDurableObjectAlarm(stub);
    expect(await over).toMatchObject({ reason: 'timeout', winner: 'p1' });
  });

  it('cleanup after the match deletes the room storage', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    const over = nextMessage(ws1, 'game_over');
    ws2.send(JSON.stringify({ type: 'forfeit' }));
    await over;

    await setDeadline(stub, 'cleanup', Date.now() - 1);
    await runDurableObjectAlarm(stub);
    const remaining = await runInDurableObject(stub, async (instance) => instance.ctx.storage.get('state'));
    expect(remaining).toBeUndefined();
  });
});
