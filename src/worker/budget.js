// Resource budget tracing (docs/RESOURCE_BUDGET.md).
//
// Counts what Cloudflare meters on the Free plan, so tools/budget/measure.mjs can read the cost of one player action:
//   Worker requests by route; D1 rows read and written (the `meta` of every statement); Durable Object fetches, RPC
//   calls, alarms, incoming socket messages, storage calls, and the wall time spent inside object handlers.
//
// OFF unless `env.BUDGET_TRACE === '1'`. That variable is never in wrangler.toml; only the measuring script sets it,
// on its own local `wrangler dev`. When it is off:
//   - traceEnv() returns the very same env object and budgetRoute() returns null (the caller's normal 404 follows);
//   - a traced() class adds one string comparison when an object is constructed and nothing else: `ctx`, `env`,
//     the storage and every method are the originals (test/worker/budget.test.js proves all of this).
//
// The counters live in this module, so they are per isolate. Local workerd runs the Worker and its Durable Objects
// in one isolate, which is the only place this is used; the measuring script checks that object counts do arrive.

export const BUDGET_PATH = '/api/v1/dev/budget';

const on = (env) => Boolean(env) && env.BUDGET_TRACE === '1';

const STORAGE_CALLS = ['get', 'put', 'delete', 'list', 'deleteAll', 'setAlarm', 'getAlarm', 'deleteAlarm'];

function fresh() {
  return {
    worker: { requests: 0, routes: {} },
    // `sql` has one entry per statement text (its first 90 characters): how often it ran and the rows it read and wrote.
    d1: { statements: 0, rowsRead: 0, rowsWritten: 0, unmetered: 0, fromWorker: { rowsRead: 0, rowsWritten: 0 }, fromObjects: { rowsRead: 0, rowsWritten: 0 }, sql: {} },
    objects: {
      fetch: 0, rpc: 0, alarm: 0, wsMessage: 0, wsClose: 0, wsError: 0, wsAccept: 0, handlerMs: 0, timerHoldMs: 0,
      storage: Object.fromEntries(STORAGE_CALLS.map((name) => [name, 0])),
      byClass: {},
    },
  };
}

let counters = fresh();

/** The counters so far. Reading them does not change them. */
export const budgetSnapshot = () => structuredClone(counters);
export function budgetReset() {
  counters = fresh();
}

// ---- Worker requests ----

/** The route a request counts under: the method and the path with its changing parts named. */
export function routeKey(method, pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  const named = path
    .replace(/^\/api\/v1\/h2h\/rooms\/[^/]+\/ws$/, '/api/v1/h2h/rooms/:code/ws')
    .replace(/^\/api\/v1\/friends\/challenges\/[^/]+$/, '/api/v1/friends/challenges/:code')
    .replace(/^\/api\/v1\/friends\/requests\/[^/]+\/(accept|decline)$/, '/api/v1/friends/requests/:id/$1')
    .replace(/^\/api\/v1\/friends\/(?!code\/|platform$|challenges$)[^/]+$/, '/api/v1/friends/:id')
    .replace(/^\/api\/v1\/link\/devices\/[^/]+$/, '/api/v1/link/devices/:id')
    .replace(/^\/scenes\/(?!manifest\.json$).+$/, '/scenes/:file');
  const known = named.startsWith('/api/') || named.startsWith('/scenes/') || named === '/scene-upload';
  return `${method} ${known ? named : '(other worker-first path)'}`;
}

/**
 * Called once per request at the Worker entry. Off: returns `env` itself. On: counts the request and returns an env
 * whose D1 bindings report their rows. The budget route itself is not counted.
 */
export function traceEnv(request, env) {
  if (!on(env)) return env;
  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') !== BUDGET_PATH) {
    const key = routeKey(request.method, url.pathname);
    counters.worker.requests += 1;
    counters.worker.routes[key] = (counters.worker.routes[key] || 0) + 1;
  }
  return withD1(env, 'fromWorker');
}

/** GET /api/v1/dev/budget: the counters, which are then set back to zero. Null (so the caller answers 404) when off. */
export function budgetRoute(request, env) {
  if (!on(env)) return null;
  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') !== BUDGET_PATH || request.method !== 'GET') return null;
  const body = JSON.stringify(budgetSnapshot());
  budgetReset();
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

// ---- D1 ----

function withD1(env, site) {
  const traced = { ...env };
  for (const name of ['DB', 'TESTERS']) if (env[name]) traced[name] = traceD1(env[name], site);
  return traced;
}

const sqlKey = (sql) => String(sql).replace(/\s+/g, ' ').trim().slice(0, 90);

function noteMeta(site, meta, sql) {
  const read = (meta && meta.rows_read) || 0;
  const written = (meta && meta.rows_written) || 0;
  const key = sqlKey(sql);
  const entry = counters.d1.sql[key] || (counters.d1.sql[key] = { runs: 0, rowsRead: 0, rowsWritten: 0 });
  entry.runs += 1;
  entry.rowsRead += read;
  entry.rowsWritten += written;
  counters.d1.statements += 1;
  counters.d1.rowsRead += read;
  counters.d1.rowsWritten += written;
  counters.d1[site].rowsRead += read;
  counters.d1[site].rowsWritten += written;
}

const realStatement = new WeakMap();

function traceStatement(statement, site, sql) {
  const traced = {
    bind: (...values) => traceStatement(statement.bind(...values), site, sql),
    async run() {
      const result = await statement.run();
      noteMeta(site, result.meta, sql);
      return result;
    },
    async all() {
      const result = await statement.all();
      noteMeta(site, result.meta, sql);
      return result;
    },
    // first() gives no meta, so it is run as all(): the same query and the same rows read, and the first row is returned.
    async first(column) {
      const result = await statement.all();
      noteMeta(site, result.meta, sql);
      const row = result.results && result.results.length ? result.results[0] : null;
      if (row === null || column === undefined) return row;
      if (!(column in row)) throw new Error(`D1_ERROR: Column not found (${column})`);
      return row[column];
    },
    // raw() gives no meta either. It is not used by the game; it is passed through and counted as unmetered.
    async raw(options) {
      counters.d1.unmetered += 1;
      return statement.raw(options);
    },
  };
  realStatement.set(traced, { statement, sql });
  return traced;
}

/** A D1 binding that adds `meta.rows_read` and `meta.rows_written` of every statement to the counters. */
export function traceD1(db, site) {
  return {
    prepare: (sql) => traceStatement(db.prepare(sql), site, sql),
    async batch(statements) {
      const real = statements.map((s) => realStatement.get(s) || { statement: s, sql: '(untraced statement)' });
      const results = await db.batch(real.map((r) => r.statement));
      results.forEach((result, i) => noteMeta(site, result.meta, real[i].sql));
      return results;
    },
    async exec(sql) {
      counters.d1.unmetered += 1;
      return db.exec(sql);
    },
    withSession: (...args) => traceD1(db.withSession(...args), site),
    dump: (...args) => db.dump(...args),
  };
}

// ---- Durable Objects ----

const HANDLERS = { fetch: 'fetch', alarm: 'alarm', webSocketMessage: 'wsMessage', webSocketClose: 'wsClose', webSocketError: 'wsError' };

function classCounters(name) {
  if (!counters.objects.byClass[name]) counters.objects.byClass[name] = { fetch: 0, rpc: 0, alarm: 0, wsMessage: 0, wsClose: 0, wsError: 0, wsAccept: 0, handlerMs: 0, storagePut: 0, storageDelete: 0, setAlarm: 0, storageGet: 0 };
  return counters.objects.byClass[name];
}

// How many rows a storage call touches: one per key (put({a, b}) and get([a, b]) touch two).
function keysOf(method, args) {
  const first = args[0];
  if (method === 'put' && first !== null && typeof first === 'object') return Object.keys(first).length;
  if ((method === 'get' || method === 'delete') && Array.isArray(first)) return first.length;
  return 1;
}

function traceStorage(storage, name) {
  return new Proxy(storage, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof value !== 'function') return value;
      if (!STORAGE_CALLS.includes(prop)) return value.bind(target);
      return (...args) => {
        const rows = keysOf(prop, args);
        counters.objects.storage[prop] += rows;
        const own = classCounters(name);
        if (prop === 'put') own.storagePut += rows;
        else if (prop === 'delete') own.storageDelete += rows;
        else if (prop === 'setAlarm') own.setAlarm += 1;
        else if (prop === 'get') own.storageGet += rows;
        return value.apply(target, args);
      };
    },
  });
}

// `holdMs`: the class arms a timer of that length on every socket it accepts (the 10 s "no hello" timer of MatchRoom
// and Matchmaker). A pending timer keeps an object in memory and unable to hibernate, which is billed as duration.
// Overlapping timers of one object are counted once.
function traceCtx(ctx, name, holdMs) {
  const storage = traceStorage(ctx.storage, name);
  let heldUntil = 0;
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'storage') return storage;
      const value = Reflect.get(target, prop);
      if (typeof value !== 'function') return value;
      if (prop !== 'acceptWebSocket') return value.bind(target);
      return (...args) => {
        counters.objects.wsAccept += 1;
        classCounters(name).wsAccept += 1;
        const now = Date.now();
        counters.objects.timerHoldMs += Math.max(0, now + holdMs - Math.max(now, heldUntil));
        heldUntil = Math.max(heldUntil, now + holdMs);
        return value.apply(target, args);
      };
    },
  });
}

function timedMethod(original, kind, name) {
  return async function tracedHandler(...args) {
    const started = Date.now();
    counters.objects[kind] += 1;
    classCounters(name)[kind] += 1;
    try {
      return await original.apply(this, args);
    } finally {
      const spent = Date.now() - started;
      counters.objects.handlerMs += spent;
      classCounters(name).handlerMs += spent;
    }
  };
}

/**
 * A Durable Object class that counts itself when tracing is on. `rpc` lists the methods other code calls on its stub;
 * `holdMsOnAccept` is the timer the class arms for each accepted socket (see traceCtx).
 * Off: the constructor compares one string and the object is exactly the base class's. On: this one object gets a
 * prototype whose handlers and RPC methods count and time each call, and a `ctx` and `env` that count storage and D1.
 */
export function traced(Base, { name, rpc = [], holdMsOnAccept = 0 }) {
  class Traced extends Base {
    constructor(ctx, env) {
      super(ctx, env);
      if (!on(env)) return;
      this.ctx = traceCtx(ctx, name, holdMsOnAccept);
      this.env = withD1(env, 'fromObjects');
      Object.setPrototypeOf(this, countingProto);
    }
  }
  const countingProto = Object.create(Traced.prototype);
  const methods = [...Object.entries(HANDLERS), ...rpc.map((method) => [method, 'rpc'])];
  for (const [method, kind] of methods) {
    const original = Base.prototype[method];
    if (typeof original !== 'function') continue;
    Object.defineProperty(countingProto, method, { value: timedMethod(original, kind, name), writable: true, configurable: true });
  }
  return Traced;
}
