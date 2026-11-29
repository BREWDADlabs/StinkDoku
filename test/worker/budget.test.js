import { env, SELF, runInDurableObject, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import worker, { MatchRoom } from '../../src/worker/index.js';
import { MatchRoom as MatchRoomBase } from '../../src/worker/room.js';
import { BUDGET_PATH, budgetReset, budgetRoute, budgetSnapshot, routeKey, traceD1, traceEnv, traced } from '../../src/worker/budget.js';

// Resource tracing is off unless BUDGET_TRACE is '1' (set only by tools/budget/measure.mjs on its own local
// dev server). These tests prove it changes nothing when off, and that it counts correctly when on.
const BASE = 'https://example.com/api/v1';
const onEnv = { ...env, BUDGET_TRACE: '1' };
const ZERO = JSON.stringify(budgetSnapshot());

async function call(request, withEnv) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(request, withEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const post = (path, body = {}, headers = {}) => new Request(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = (path, headers = {}) => new Request(`${BASE}${path}`, { headers });
const readBudget = async () => (await call(new Request(`https://example.com${BUDGET_PATH}`), onEnv)).json();

beforeEach(() => budgetReset());

describe('budget tracing is off by default', () => {
  it('is not set in the Worker configuration', () => {
    expect(env.BUDGET_TRACE).toBeUndefined();
  });

  it('the Worker entry passes on the very same env object, and the dev route does not exist', async () => {
    const request = get('/health');
    expect(traceEnv(request, env)).toBe(env);
    expect(budgetRoute(new Request(`https://example.com${BUDGET_PATH}`), env)).toBeNull();
    const res = await SELF.fetch(`https://example.com${BUDGET_PATH}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
    const other = await SELF.fetch(`${BASE}/no-such-route`);
    expect([...res.headers].sort()).toEqual([...other.headers].sort()); // the same answer as any unknown route
  });

  it('real traffic leaves every counter at zero', async () => {
    const created = await (await SELF.fetch(post('/device', { platform: 'web' }))).json();
    const auth = { Authorization: `Device ${created.deviceId}.${created.deviceKey}` };
    expect((await SELF.fetch(get('/device', auth))).status).toBe(200);
    const { roomCode } = await (await SELF.fetch(post('/h2h/rooms', { n: 6 }))).json();
    const ws = (await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } })).webSocket;
    ws.accept();
    const pong = new Promise((resolve) => ws.addEventListener('message', (event) => resolve(event.data), { once: true }));
    ws.send(JSON.stringify({ type: 'ping', t: 1 }));
    expect(JSON.parse(await pong).type).toBe('pong');
    ws.close();
    expect(JSON.stringify(budgetSnapshot())).toBe(ZERO);
  });

  it('a Durable Object is exactly its base class: same prototype methods, same ctx, storage and env', async () => {
    expect(Object.getPrototypeOf(MatchRoom.prototype)).toBe(MatchRoomBase.prototype);
    expect(Object.getOwnPropertyNames(MatchRoom.prototype)).toEqual(['constructor']); // nothing is overridden
    const { roomCode } = await (await SELF.fetch(post('/h2h/rooms', { n: 6 }))).json();
    await runInDurableObject(env.ROOM.get(env.ROOM.idFromName(roomCode)), (instance) => {
      expect(Object.getPrototypeOf(instance)).toBe(MatchRoom.prototype);
      for (const method of ['fetch', 'alarm', 'webSocketMessage', 'webSocketClose', 'init', 'info', 'endForPlayer']) {
        expect(instance[method], method).toBe(MatchRoomBase.prototype[method]);
      }
      // A counting wrapper hands out a new function on every read; the real objects do not.
      expect(instance.ctx.storage.put).toBe(instance.ctx.storage.put);
      expect(instance.ctx.acceptWebSocket).toBe(instance.ctx.acceptWebSocket);
      expect(instance.env.DB.prepare).toBe(instance.env.DB.prepare);
      expect(instance.env.BUDGET_TRACE).toBeUndefined();
    });
  });

  it('traced() on a plain class: off means the constructor does nothing extra', () => {
    class Plain {
      constructor(ctx, env2) { this.ctx = ctx; this.env = env2; }
      fetch() { return 'base'; }
      hello() { return 'hi'; }
    }
    const Wrapped = traced(Plain, { name: 'Plain', rpc: ['hello'] });
    const ctx = { storage: { put() {} } };
    const env2 = { DB: {} };
    const object = new Wrapped(ctx, env2);
    expect(object.ctx).toBe(ctx);
    expect(object.env).toBe(env2);
    expect(object.fetch).toBe(Plain.prototype.fetch);
    expect(object.hello).toBe(Plain.prototype.hello);
    expect(Object.getPrototypeOf(object)).toBe(Wrapped.prototype);
  });
});

describe('budget tracing on: the Worker', () => {
  it('counts requests by route and D1 rows, and answers exactly as it does when off', async () => {
    const created = await (await call(post('/device', { platform: 'web' }), onEnv)).json();
    const auth = { Authorization: `Device ${created.deviceId}.${created.deviceKey}` };
    const tracedReply = await call(get('/device', auth), onEnv);
    const plainReply = await call(get('/device', auth), env);
    expect(tracedReply.status).toBe(plainReply.status);
    expect(await tracedReply.json()).toEqual(await plainReply.json());
    await call(get('/friends/not-a-route/x', auth), onEnv);

    const seen = budgetSnapshot();
    expect(seen.worker.requests).toBe(3); // the untraced call is not counted
    expect(seen.worker.routes).toEqual({ 'POST /api/v1/device': 1, 'GET /api/v1/device': 1, 'GET /api/v1/friends/not-a-route/x': 1 });
    expect(seen.d1.rowsWritten).toBeGreaterThanOrEqual(2); // a player row and a device row, plus their indexes
    expect(seen.d1.rowsRead).toBeGreaterThan(0);
    expect(seen.d1.fromWorker.rowsWritten).toBe(seen.d1.rowsWritten);
    expect(seen.d1.fromObjects).toEqual({ rowsRead: 0, rowsWritten: 0 });
    expect(seen.d1.unmetered).toBe(0);
  });

  it('the dev route returns the counters and resets them, and is not counted itself', async () => {
    await call(get('/health'), onEnv);
    const first = await readBudget();
    expect(first.worker).toEqual({ requests: 1, routes: { 'GET /api/v1/health': 1 } });
    expect(JSON.stringify(await readBudget())).toBe(ZERO);
    expect((await call(new Request(`https://example.com${BUDGET_PATH}`, { method: 'POST' }), onEnv)).status).toBe(404);
  });

  it('names the changing parts of a path', () => {
    expect(routeKey('GET', '/api/v1/h2h/rooms/ABC234/ws')).toBe('GET /api/v1/h2h/rooms/:code/ws');
    expect(routeKey('DELETE', '/api/v1/friends/challenges/ABC234')).toBe('DELETE /api/v1/friends/challenges/:code');
    expect(routeKey('DELETE', '/api/v1/friends/0b0e7f0a-1111-4222-8333-444455556666')).toBe('DELETE /api/v1/friends/:id');
    expect(routeKey('GET', '/api/v1/friends/challenges')).toBe('GET /api/v1/friends/challenges');
    expect(routeKey('POST', '/api/v1/friends/code/rotate')).toBe('POST /api/v1/friends/code/rotate');
    expect(routeKey('GET', '/scenes/manifest.json')).toBe('GET /scenes/manifest.json');
    expect(routeKey('GET', '/scenes/balloon-house.webp')).toBe('GET /scenes/:file');
    expect(routeKey('GET', '/tester')).toBe('GET (other worker-first path)');
    expect(routeKey('GET', '/api/v1/device/')).toBe('GET /api/v1/device');
  });
});

describe('budget tracing on: D1 statements behave as before', () => {
  const db = () => traceD1(env.DB, 'fromWorker');

  it('first() returns what the real first() returns, with and without a row or a column', async () => {
    await env.DB.prepare("insert into players (id, nickname, created_at, streak, best_streak, banned) values ('budget-p1', 'Budget One', 1, 0, 0, 0)").run();
    const sql = 'select id, nickname from players where id = ?';
    expect(await db().prepare(sql).bind('budget-p1').first()).toEqual(await env.DB.prepare(sql).bind('budget-p1').first());
    expect(await db().prepare(sql).bind('nobody').first()).toBeNull();
    expect(await db().prepare(sql).bind('budget-p1').first('nickname')).toBe('Budget One');
    expect(budgetSnapshot().d1.statements).toBe(3);
    expect(budgetSnapshot().d1.rowsRead).toBeGreaterThanOrEqual(2);
  });

  it('run(), all() and batch() pass their results through and add up the rows', async () => {
    const insert = "insert into players (id, nickname, created_at, streak, best_streak, banned) values (?, 'Budget Two', 1, 0, 0, 0)";
    const one = await db().prepare(insert).bind('budget-p2').run();
    expect(one.meta.changes).toBe(1);
    const afterOne = budgetSnapshot().d1.rowsWritten;
    expect(afterOne).toBe(one.meta.rows_written);
    expect(afterOne).toBeGreaterThanOrEqual(1);
    const d = db();
    const many = await d.batch([d.prepare(insert).bind('budget-p3'), d.prepare(insert).bind('budget-p4')]);
    expect(many.map((r) => r.meta.changes)).toEqual([1, 1]);
    expect(budgetSnapshot().d1.rowsWritten).toBe(afterOne + many[0].meta.rows_written + many[1].meta.rows_written);
    const listed = await d.prepare("select id from players where id like 'budget-p%' order by id").all();
    expect(listed.results.map((r) => r.id)).toEqual(expect.arrayContaining(['budget-p2', 'budget-p3', 'budget-p4']));
    expect(budgetSnapshot().d1.statements).toBe(4);
    // Each statement text is listed with what it cost.
    const bySql = budgetSnapshot().d1.sql;
    const insertKey = Object.keys(bySql).find((key) => key.startsWith('insert into players'));
    expect(bySql[insertKey]).toEqual({ runs: 3, rowsRead: expect.any(Number), rowsWritten: budgetSnapshot().d1.rowsWritten });
    expect(insertKey.length).toBeLessThanOrEqual(90);
  });
});

describe('budget tracing on: a Durable Object', () => {
  function build() {
    const calls = [];
    const storage = {
      async get(key) { calls.push(['get', key]); return undefined; },
      async put(key, value) { calls.push(['put', key, value]); },
      async delete(key) { calls.push(['delete', key]); return true; },
      async setAlarm(when) { calls.push(['setAlarm', when]); },
      async deleteAlarm() { calls.push(['deleteAlarm']); },
      other() { return this; },
    };
    const ctx = { storage, id: 'object-1', acceptWebSocket(ws) { calls.push(['accept', ws]); }, getWebSockets() { return [this.id]; } };
    class Room {
      constructor(c, e) { this.ctx = c; this.env = e; }
      async fetch() { this.ctx.acceptWebSocket('socket'); await this.ctx.storage.get('state'); return 'upgraded'; }
      async webSocketMessage() { await this.ctx.storage.put('state', { a: 1 }); await this.ctx.storage.setAlarm(5); }
      async webSocketClose() { await this.ctx.storage.put({ a: 1, b: 2 }); }
      async alarm() { await this.ctx.storage.delete(['a', 'b', 'c']); await this.ctx.storage.deleteAlarm(); }
      async info() { await this.env.DB.prepare('select 1 as x').first(); return { ok: true }; }
      helper() { return 'not counted'; }
    }
    const Wrapped = traced(Room, { name: 'Room', rpc: ['info'], holdMsOnAccept: 10_000 });
    return { calls, ctx, storage, Room, object: new Wrapped(ctx, { ...env, BUDGET_TRACE: '1' }) };
  }

  it('counts fetches, RPC calls, alarms, socket messages and storage calls, and still does the work', async () => {
    const { calls, object } = build();
    expect(await object.fetch()).toBe('upgraded');
    await object.webSocketMessage();
    await object.webSocketMessage();
    await object.webSocketClose();
    await object.alarm();
    expect(await object.info()).toEqual({ ok: true });
    expect(object.helper()).toBe('not counted');
    expect(calls.map((c) => c[0])).toEqual(['accept', 'get', 'put', 'setAlarm', 'put', 'setAlarm', 'put', 'delete', 'deleteAlarm']);

    const { objects, d1 } = budgetSnapshot();
    expect(objects).toMatchObject({ fetch: 1, rpc: 1, alarm: 1, wsMessage: 2, wsClose: 1, wsAccept: 1 });
    expect(objects.timerHoldMs).toBe(10_000); // one accept arms one 10 s timer
    await object.fetch(); // a second socket straight after: the two timers overlap and are not counted twice
    expect(budgetSnapshot().objects.timerHoldMs).toBeLessThan(10_100);
    budgetSnapshot().objects.fetch = 99; // a snapshot is a copy
    expect(budgetSnapshot().objects.fetch).toBe(2);
    expect(objects.storage).toMatchObject({ get: 1, put: 4, delete: 3, setAlarm: 2, deleteAlarm: 1 }); // put({a, b}) is two rows
    expect(objects.byClass.Room).toMatchObject({ fetch: 1, rpc: 1, alarm: 1, wsMessage: 2, storagePut: 4, storageDelete: 3, setAlarm: 2 });
    expect(objects.handlerMs).toBeGreaterThanOrEqual(0);
    expect(d1.fromObjects.rowsRead + d1.statements).toBeGreaterThanOrEqual(1);
  });

  it('uncounted members of ctx and storage still work on the real object', () => {
    const { ctx, storage, object } = build();
    expect(object.ctx.getWebSockets()).toEqual(['object-1']);
    expect(object.ctx.id).toBe('object-1');
    expect(object.ctx.storage.other()).toBe(storage);
    expect(object.ctx).not.toBe(ctx);
  });

  it('a handler that throws is still counted and timed, and the error is passed on', async () => {
    class Bad { constructor(c, e) { this.ctx = c; this.env = e; } async alarm() { throw new Error('boom'); } }
    const object = new (traced(Bad, { name: 'Bad' }))({ storage: {} }, { BUDGET_TRACE: '1' });
    await expect(object.alarm()).rejects.toThrow('boom');
    expect(budgetSnapshot().objects.alarm).toBe(1);
  });
});
