import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { POOL_VERSION, poolBoard, poolCount, poolId } from '../../src/shared/h2hPool.js';
import { rateLogic } from '../legacy/js/levels.js';
import { createDevice } from '../../src/worker/auth.js';
import { pickBoard } from '../../src/worker/rooms.js';

const BASE = 'https://example.com/api/v1';

async function room(body) {
  const res = await SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
  const { roomCode } = await res.json();
  const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
  const { n } = await stub.info();
  return { stub, n };
}

describe('head-to-head room sizes', () => {
  it('makes rooms of size 6, 7, 8 and 9; anything else, or no size at all (older apps), is 6', async () => {
    for (const n of [6, 7, 8, 9]) expect((await room({ n })).n).toBe(n);
    expect((await room({})).n).toBe(6);
    expect((await room({ n: 10 })).n).toBe(6);
    expect((await room({ n: '9' })).n).toBe(6);
  });

  it('a 9x9 room has a full board whose solution puts one dragon in every row, column and area, none touching', async () => {
    const { stub } = await room({ n: 9 });
    const board = await runInDurableObject(stub, (instance) => instance.ctx.storage.get('state'));
    expect(board.regions).toHaveLength(81);
    expect(board.solution).toHaveLength(9);
    expectValid(9, board.regions, board.solution);
  });
});

function expectValid(n, regions, solution) {
  expect(new Set(solution).size).toBe(n);
  expect(new Set(solution.map((col, row) => regions[row * n + col])).size).toBe(n);
  for (let row = 1; row < n; row += 1) expect(Math.abs(solution[row] - solution[row - 1])).toBeGreaterThan(1);
}

describe('the ready-made 8x8 and 9x9 boards', () => {
  for (const n of [8, 9]) {
    it(`has at least 5,000 ${n}x${n} boards, all different; a sample is valid and solvable by logic alone (tools/verify-pool.mjs checks every one)`, () => {
      const count = poolCount(n);
      expect(count).toBeGreaterThanOrEqual(5000);
      expect(new Set(Array.from({ length: count }, (_, i) => poolBoard(n, i).regionsText)).size).toBe(count);
      for (let i = 0; i < count; i += Math.floor(count / 60)) {
        const { regions, solution } = poolBoard(n, i);
        expect(regions).toHaveLength(n * n);
        expectValid(n, regions, solution);
        expect(rateLogic(n, regions).solved).toBe(true);
      }
    });
  }

  it('ids are permanent and unambiguous: above 2^32, different for every size and index', () => {
    expect(poolId(9, 0)).toBe(10_000_000_000 + POOL_VERSION * 1_000_000_000 + 9 * 10_000_000);
    expect(poolId(8, 5)).not.toBe(poolId(9, 5));
    expect(poolId(9, 0)).toBeGreaterThan(2 ** 32);
  });
});

describe('rematches use the ready-made pool and never repeat the board', () => {
  it('pickBoard avoids the board it is told to avoid', () => {
    for (let i = 0; i < 300; i += 1) {
      const first = pickBoard(9);
      expect(pickBoard(9, first.regions.join('')).regions.join('')).not.toBe(first.regions.join(''));
    }
  });

  it('a 9x9 rematch deals a different pool board each time', async () => {
    const res = await SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n: 9 }) });
    const { roomCode } = await res.json();
    const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
    const open = async () => {
      const r = await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } });
      r.webSocket.accept();
      return r.webSocket;
    };
    const next = (ws, type) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), 3000);
      const on = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === type) { clearTimeout(timer); ws.removeEventListener('message', on); resolve(data); }
      };
      ws.addEventListener('message', on);
    });
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const ws1 = await open();
    const w1 = next(ws1, 'welcome');
    ws1.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
    await w1;
    const ws2 = await open();
    const w2 = next(ws2, 'welcome');
    ws2.send(JSON.stringify({ type: 'hello', deviceId: b.deviceId, deviceKey: b.deviceKey }));
    await w2;
    const startNow = async () => {
      await runInDurableObject(stub, async (instance) => {
        const state = await instance.ctx.storage.get('state');
        state.deadlines.start = Date.now() - 1;
        await instance.ctx.storage.put('state', state);
      });
      const started = next(ws1, 'start');
      await runDurableObjectAlarm(stub);
      await started;
    };
    const c0 = next(ws1, 'countdown');
    ws1.send(JSON.stringify({ type: 'ready' }));
    ws2.send(JSON.stringify({ type: 'ready' }));
    const first = await c0;
    await startNow();
    const seen = [first.regions.join('')];
    for (let round = 0; round < 2; round += 1) {
      const over = next(ws1, 'game_over');
      ws2.send(JSON.stringify({ type: 'forfeit' }));
      await over;
      const countdown = next(ws1, 'countdown');
      ws1.send(JSON.stringify({ type: 'rematch' }));
      ws2.send(JSON.stringify({ type: 'rematch' }));
      const c = await countdown;
      seen.push(c.regions.join(''));
      await startNow();
    }
    const pooled = new Set(Array.from({ length: poolCount(9) }, (_, i) => poolBoard(9, i).regionsText));
    expect(seen.every((regions) => pooled.has(regions))).toBe(true);
    const stored = await runInDurableObject(stub, (instance) => instance.ctx.storage.get('state'));
    expect(stored.seed).toBeGreaterThan(2 ** 32);
    expect(seen[1]).not.toBe(seen[0]);
    expect(seen[2]).not.toBe(seen[1]);
  });
});
