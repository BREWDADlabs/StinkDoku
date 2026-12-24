// The head-to-head limits of the branch against what the released apps do. An old app (v1.0.1-53 and v1.0.3-56 share h2hClient.ts
// and session.ts) says `hello` { type, deviceId, deviceKey, nickname, auto? }, `ready`, `mark` { type, seq, index, mark }, `forfeit`,
// `rematch` and `ping` { type, t }. Rematches in one room and recorded wins per hour are capped to stop a forfeit loop farming
// wins; a pair that really plays many matches in a row must not be stopped by them.
import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { MAX_MATCHES_PER_ROOM, MAX_WINS_PER_HOUR } from '../../src/worker/room-limits.js';

const BASE = 'https://example.com/api/v1';

async function createRoom() {
  return SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n: 6 }) }).then((r) => r.json());
}
async function openSocket(roomCode) {
  const res = await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } });
  if (res.status !== 101) throw new Error(`upgrade failed: ${res.status}`);
  const ws = res.webSocket;
  ws.accept();
  return ws;
}
function nextMessage(ws, type, ms = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error(`timeout waiting for ${type || 'any'}`)); }, ms);
    function onMessage(event) {
      const data = JSON.parse(event.data);
      if (!type || data.type === type) { clearTimeout(timer); ws.removeEventListener('message', onMessage); resolve(data); }
    }
    ws.addEventListener('message', onMessage);
  });
}
// The hello of h2hClient.ts, with the longest nickname the app lets a player keep.
async function joinTwo(roomCode) {
  const a = await createDevice(env, 'Puffy Snortwing 42');
  const b = await createDevice(env, 'Snorty Chompsnout 11');
  const hello = (d) => JSON.stringify({ type: 'hello', deviceId: d.deviceId, deviceKey: d.deviceKey, nickname: 'N'.repeat(40) });
  const ws1 = await openSocket(roomCode);
  const w1 = nextMessage(ws1, 'welcome');
  ws1.send(hello(a));
  await w1;
  const ws2 = await openSocket(roomCode);
  const w2 = nextMessage(ws2, 'welcome');
  ws2.send(hello(b));
  await w2;
  return { a, b, ws1, ws2 };
}
const expireStart = (stub) => runInDurableObject(stub, async (instance) => {
  const state = await instance.ctx.storage.get('state');
  state.deadlines.start = Date.now() - 1;
  await instance.ctx.storage.put('state', state);
});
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

describe('a pair that really plays many matches in one room', () => {
  it('limits are set so that neither is reached in an ordinary long session', () => {
    // The quickest real match (a 4 by 4 board, a 3 s countdown and both players pressing rematch) is about 15 s, so 20 matches is 5 minutes.
    expect(MAX_MATCHES_PER_ROOM).toBeGreaterThanOrEqual(100);
    expect(MAX_WINS_PER_HOUR).toBeGreaterThanOrEqual(30);
  });

  it('can still vote for a rematch after 25 finished matches in the room', async () => {
    const { roomCode: code } = await createRoom();
    const { ws1, ws2 } = await joinTwo(code);
    const stub = await startMatch(code, ws1, ws2);
    const over = nextMessage(ws1, 'game_over');
    ws2.send(JSON.stringify({ type: 'forfeit' }));
    await over;
    await runInDurableObject(stub, async (instance) => {
      const state = await instance.ctx.storage.get('state');
      state.finishedCount = 25;
      await instance.ctx.storage.put('state', state);
      instance.messageTimes.clear();
    });
    const countdown = nextMessage(ws1, 'countdown');
    ws1.send(JSON.stringify({ type: 'rematch' }));
    ws2.send(JSON.stringify({ type: 'rematch' }));
    expect((await countdown).type).toBe('countdown');
  });

  it('is not refused a recorded win until it has 30 in the last hour', async () => {
    const { roomCode: code } = await createRoom();
    const { a, ws1, ws2 } = await joinTwo(code);
    const playerId = (await env.DB.prepare('select player_id from devices where id = ?').bind(a.deviceId).first()).player_id;
    const now = Date.now();
    for (let i = 0; i < MAX_WINS_PER_HOUR - 1; i += 1) {
      await env.DB.prepare("insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, started_at, ended_at) values (?, 'HEAVY1', 6, 1, ?, 'other', ?, 'forfeit', ?, ?)")
        .bind(crypto.randomUUID(), playerId, playerId, now - 120_000, now - 60_000).run();
    }
    await startMatch(code, ws1, ws2);
    const over = nextMessage(ws2, 'game_over');
    ws2.send(JSON.stringify({ type: 'forfeit' })); // ws1's player wins: the 30th row of the hour
    await over;
    const rows = await env.DB.prepare("select count(*) as c from h2h_matches where room_code = ?").bind(code).first();
    expect(rows.c).toBe(1);
  });
});
