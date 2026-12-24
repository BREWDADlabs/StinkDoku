import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { MAX_MATCHES_PER_ROOM } from '../../src/worker/room-limits.js';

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
  await c1;
  const s1 = nextMessage(ws1, 'start');
  await expireStart(stub);
  await runDurableObjectAlarm(stub);
  await s1;
}
const rowsFor = async (code) => (await env.DB.prepare('select count(*) as c from h2h_matches where room_code = ?').bind(code).first()).c;

describe('a forfeit and rematch loop cannot farm wins', () => {
  it('stops rematches once a room has finished its allowance of matches, and records a row for each', async () => {
    const { roomCode: code } = await createRoom();
    const { ws1, ws2 } = await joinTwo(code);
    const stub = await startMatch(code, ws1, ws2);
    // The room has played all but two of its matches already (the loop itself is not slow to run, but a hundred rounds would be).
    await runInDurableObject(stub, async (instance) => {
      const state = await instance.ctx.storage.get('state');
      state.finishedCount = MAX_MATCHES_PER_ROOM - 2;
      await instance.ctx.storage.put('state', state);
    });
    for (let i = 1; i <= 2; i += 1) {
      await runInDurableObject(stub, (instance) => instance.messageTimes.clear()); // this test is about the match cap, not the message rate
      await forfeit(ws1, ws2);
      if (i < 2) await rematchAndStart(stub, ws1, ws2);
    }
    expect(await rowsFor(code)).toBe(2);
    await runInDurableObject(stub, (instance) => instance.messageTimes.clear());
    const refused = nextMessage(ws1, 'error');
    ws1.send(JSON.stringify({ type: 'rematch' }));
    ws2.send(JSON.stringify({ type: 'rematch' }));
    expect((await refused).code).toBe('rematch_limit');
    expect((await stateOf(stub)).phase).toBe('finished');
    expect(await rowsFor(code)).toBe(2);
  }, 60_000);

  it('does not record another win for a player who already has 30 in the last hour', async () => {
    const { roomCode: code } = await createRoom();
    const { a, ws1, ws2 } = await joinTwo(code);
    const playerId = (await env.DB.prepare('select player_id from devices where id = ?').bind(a.deviceId).first()).player_id;
    const now = Date.now();
    for (let i = 0; i < 30; i += 1) {
      await env.DB.prepare("insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, started_at, ended_at) values (?, 'FARM01', 6, 1, ?, 'other', ?, 'forfeit', ?, ?)")
        .bind(crypto.randomUUID(), playerId, playerId, now - 60_000, now - 30_000).run();
    }
    await startMatch(code, ws1, ws2);
    await forfeit(ws1, ws2);
    expect(await rowsFor(code)).toBe(0);
  });
});
