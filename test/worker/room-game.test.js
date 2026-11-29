import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';

async function createRoom() {
  return SELF.fetch(`${BASE}/h2h/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  }).then((r) => r.json());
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

async function joinTwo(roomCode) {
  const a = await createDevice(env, 'Puffy Snortwing 42');
  const b = await createDevice(env, 'Snorty Chompsnout 11');
  const ws1 = await openSocket(roomCode);
  const welcome1 = nextMessage(ws1, 'welcome');
  ws1.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
  await welcome1;
  const ws2 = await openSocket(roomCode);
  const welcome2 = nextMessage(ws2, 'welcome');
  ws2.send(JSON.stringify({ type: 'hello', deviceId: b.deviceId, deviceKey: b.deviceKey }));
  await welcome2;
  return { a, b, ws1, ws2 };
}

// NOTE: WebSocket `message` events are dropped if no listener is attached when
// they arrive, so every listener below is registered *before* the action that
// triggers the message.
async function startMatch(roomCode, ws1, ws2) {
  const countdown1 = nextMessage(ws1, 'countdown');
  const countdown2 = nextMessage(ws2, 'countdown');
  ws1.send(JSON.stringify({ type: 'ready' }));
  ws2.send(JSON.stringify({ type: 'ready' }));
  expect((await countdown1).regions).toHaveLength(36);
  await countdown2;

  const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
  const started1 = nextMessage(ws1, 'start');
  const started2 = nextMessage(ws2, 'start');
  // runDurableObjectAlarm fires immediately, so move the deadline into the past.
  await runInDurableObject(stub, async (instance) => {
    const state = await instance.ctx.storage.get('state');
    state.deadlines.start = Date.now() - 1;
    await instance.ctx.storage.put('state', state);
  });
  await runDurableObjectAlarm(stub);
  await started1;
  await started2;
  return stub;
}

const solutionOf = (stub) => runInDurableObject(stub, async (instance) => (await instance.ctx.storage.get('state')).solution);

describe('head-to-head game loop', () => {
  it('p1 solves first → game_over solved + a D1 row', async () => {
    const { roomCode } = await createRoom();
    const { a, ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    const solution = await solutionOf(stub);
    const over = nextMessage(ws1, 'game_over');
    for (let r = 0; r < 6; r++) {
      const result = nextMessage(ws1, 'mark_result');
      ws1.send(JSON.stringify({ type: 'mark', seq: r + 1, index: r * 6 + solution[r], mark: 2 }));
      expect((await result).ok).toBe(true);
    }
    expect(await over).toMatchObject({ reason: 'solved', winner: 'p1' });
    const row = await env.DB.prepare('select * from h2h_matches where room_code = ?').bind(roomCode).first();
    expect(row).toMatchObject({ reason: 'solved', winner: a.playerId, n: 6 });
  });

  it('a wrong dragon costs a heart and reverts; opponent_progress has counts only', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    const solution = await solutionOf(stub);

    const wrongResult = nextMessage(ws1, 'mark_result');
    const wrongProgress = nextMessage(ws2, 'opponent_progress');
    ws1.send(JSON.stringify({ type: 'mark', seq: 1, index: (solution[0] + 1) % 6, mark: 2 }));
    expect(await wrongResult).toMatchObject({ ok: false, mark: 0, hearts: 2 });
    expect(await wrongProgress).toEqual({ type: 'opponent_progress', dragons: 0, hearts: 2 });

    const okResult = nextMessage(ws1, 'mark_result');
    const okProgress = nextMessage(ws2, 'opponent_progress');
    ws1.send(JSON.stringify({ type: 'mark', seq: 2, index: solution[0], mark: 2 }));
    expect((await okResult).ok).toBe(true);
    const progress = await okProgress;
    expect(progress).toEqual({ type: 'opponent_progress', dragons: 1, hearts: 2 });
    expect(Object.keys(progress).sort()).toEqual(['dragons', 'hearts', 'type']);
  });

  it('p2 running out of hearts ends the match with p1 winning', async () => {
    const { roomCode } = await createRoom();
    const { a, ws1, ws2 } = await joinTwo(roomCode);
    const stub = await startMatch(roomCode, ws1, ws2);
    const solution = await solutionOf(stub);
    const over = nextMessage(ws1, 'game_over');
    for (let i = 0; i < 3; i++) {
      const result = nextMessage(ws2, 'mark_result');
      ws2.send(JSON.stringify({ type: 'mark', seq: i + 1, index: i * 6 + ((solution[i] + 1) % 6), mark: 2 }));
      await result;
    }
    expect(await over).toMatchObject({ reason: 'out_of_hearts', winner: 'p1' });
    const row = await env.DB.prepare('select reason, winner from h2h_matches where room_code = ?').bind(roomCode).first();
    expect(row).toMatchObject({ reason: 'out_of_hearts', winner: a.playerId });
  });

  it('rejects an out-of-range mark with bad_message', async () => {
    const { roomCode } = await createRoom();
    const { ws1, ws2 } = await joinTwo(roomCode);
    await startMatch(roomCode, ws1, ws2);
    const error = nextMessage(ws1);
    ws1.send(JSON.stringify({ type: 'mark', seq: 1, index: 999, mark: 2 }));
    expect(await error).toMatchObject({ type: 'error', code: 'bad_message' });
  });
});
