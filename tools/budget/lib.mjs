// Helpers for tools/budget/measure.mjs: a local `wrangler dev` with tracing on, the counters route,
// a paced HTTP client and a small WebSocket client. Local only: every address is 127.0.0.1 and every wrangler
// command carries --local or is `wrangler dev` (which never touches a remote resource).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PORT = Number(process.env.BUDGET_PORT || 8792);
export const INSPECTOR_PORT = Number(process.env.BUDGET_INSPECTOR_PORT || 9332);
export const STATE = '.wrangler/budget';
export const HTTP = `http://127.0.0.1:${PORT}`;
export const WS = `ws://127.0.0.1:${PORT}`;
export const API = `${HTTP}/api/v1`;
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ENV = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };

function wrangler(args) {
  const done = spawnSync('npx', ['wrangler', ...args], { env: ENV, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`wrangler ${args.join(' ')} failed:\n${done.stdout}\n${done.stderr}`);
}

/** Empties the state folder and applies the migrations to its local D1. */
export function freshState() {
  rmSync(STATE, { recursive: true, force: true });
  mkdirSync(STATE, { recursive: true });
  wrangler(['d1', 'migrations', 'apply', 'stinkdoku', '--local', '--persist-to', STATE]);
}

/** Runs SQL on the local D1 of the state folder. The dev server must be stopped. */
export function localSql(sql) {
  const file = join(STATE, 'seed.sql');
  writeFileSync(file, sql);
  wrangler(['d1', 'execute', 'stinkdoku', '--local', '--persist-to', STATE, '--file', file]);
}

/**
 * Reads rows from the local D1 of the state folder. Reading is safe while the dev server runs (SQLite lets a
 * second process read); it sees what the server has committed.
 */
export function sqlRows(sql) {
  const args = ['wrangler', 'd1', 'execute', 'stinkdoku', '--local', '--persist-to', STATE, '--json', '--command', sql];
  const done = spawnSync('npx', args, { env: ENV, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`wrangler d1 execute failed:\n${done.stdout}\n${done.stderr}`);
  return JSON.parse(done.stdout.slice(done.stdout.indexOf('[')))[0].results;
}

let server = null;

/** `vars`: extra Worker variables for this run only, for example a short LIVE_RENEW_S so a renewal can be measured. */
export async function startServer(vars = {}) {
  const extra = Object.entries(vars).flatMap(([key, value]) => ['--var', `${key}:${value}`]);
  const args = ['wrangler', 'dev', '--ip', '127.0.0.1', '--port', String(PORT), '--inspector-port', String(INSPECTOR_PORT), '--persist-to', STATE, '--var', 'BUDGET_TRACE:1', ...extra, '--show-interactive-dev-session=false'];
  server = spawn('npx', args, { env: ENV, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', (chunk) => (log += chunk));
  server.stderr.on('data', (chunk) => (log += chunk));
  for (let i = 0; i < 240; i += 1) {
    await sleep(500);
    if (server.exitCode !== null) throw new Error(`wrangler dev stopped:\n${log}`);
    try {
      if ((await fetch(`${API}/health`)).ok) return;
    } catch {
      /* not up yet */
    }
  }
  throw new Error(`wrangler dev did not start:\n${log}`);
}

export async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  try {
    process.kill(-child.pid, 'SIGTERM'); // the whole group: wrangler and its workerd
  } catch {
    /* already gone */
  }
  await Promise.race([gone, sleep(8000)]);
  await sleep(500);
}

/** Reads the counters and sets them back to zero. */
export async function readCounters() {
  const res = await fetch(`${HTTP}/api/v1/dev/budget`);
  if (!res.ok) throw new Error(`the budget route answered ${res.status}: is BUDGET_TRACE on?`);
  return res.json();
}

// ---- a player ----

const calls = new Map();

/** At most 24 signed-in calls a minute for one device (the Worker allows 30). */
async function pace(deviceId) {
  const now = Date.now();
  const recent = (calls.get(deviceId) || []).filter((t) => now - t < 61_000);
  if (recent.length >= 24) await sleep(61_000 - (now - recent[0]));
  recent.push(Date.now());
  calls.set(deviceId, recent);
}

export async function request(method, path, { player = null, body, expect = 200 } = {}) {
  if (player) await pace(player.deviceId);
  const headers = {};
  if (player) headers.Authorization = `Device ${player.deviceId}.${player.deviceKey}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const url = path.startsWith('/scenes/') ? `${HTTP}${path}` : `${API}${path}`;
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status !== expect) throw new Error(`${method} ${path} answered ${res.status}: ${await res.text()}`);
  const type = res.headers.get('content-type') || '';
  if (type.includes('json')) return res.json();
  await res.arrayBuffer();
  return null;
}

/** A socket with a queue of parsed messages. `next(type)` waits for the next message of that type. */
export function openSocket(path) {
  const ws = new WebSocket(`${WS}/api/v1${path}`);
  const queue = [];
  const waiters = [];
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const at = waiters.findIndex((w) => w.type === message.type);
    if (at >= 0) waiters.splice(at, 1)[0].resolve(message);
    else queue.push(message);
  });
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error(`socket ${path} failed`)), { once: true });
  });
  return {
    opened,
    send: (message) => ws.send(JSON.stringify(message)),
    next(type, timeoutMs = 15_000) {
      const at = queue.findIndex((m) => m.type === type);
      if (at >= 0) return Promise.resolve(queue.splice(at, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no "${type}" message on ${path} within ${timeoutMs} ms`)), timeoutMs);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
    close: () => ws.close(1000, 'done'),
  };
}
