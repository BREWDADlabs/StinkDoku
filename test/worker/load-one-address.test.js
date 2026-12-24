// Numbers: 100 players behind ONE address (one IPv4, one IPv6 /64) each open the app within a minute (and, as the hard
// case, within 10 seconds). The limiters are counting stand-ins with the real shape of wrangler.toml (fixed windows on a
// virtual clock): RL_PUBLIC 600 per 10 s, RL_REGISTER_IP 120 per 60 s, RL_ROOM_IP 120 per 60 s, RL_DEVICE 30 per 60 s per key.
// Each run prints a table (path, requests per player, total, limit, 429s). The assertions are about what a player needs:
// the app's public reads, pictures, joins, registrations and room creations are never refused.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { createDevice } from '../../src/worker/auth.js';
import { createRoom } from '../../src/worker/rooms.js';
import { INDEX_KEY } from '../../src/worker/scene-upload.js';

const PLAYERS = 100;
const STALE = 20; // players whose device was deleted (Delete my data) and whose app still holds the old credential
const PICTURES = 8;
const scene = (k) => ({ id: `load-pic-${k}`, file: `load-pic-${k}.png`, w: 640, h: 480, alt: 'A small test dragon on a hill', bytes: 4 });
const ctx = { waitUntil() {}, passThroughOnException() {} };

function limiterFor(name, limit, periodS, clock, stats) {
  const counts = new Map();
  return {
    limit: async ({ key }) => {
      const slot = `${Math.floor(clock.t / periodS)}|${key}`;
      const used = (counts.get(slot) || 0) + 1;
      counts.set(slot, used);
      const group = name === 'RL_PUBLIC' ? key.split(':')[1] : name;
      const row = stats.units.get(group) || { total: 0, peak: 0 };
      row.total += 1;
      row.peak = Math.max(row.peak, used);
      stats.units.set(group, row);
      return { success: used <= limit };
    },
  };
}

async function setup() {
  const players = [];
  for (let i = 0; i < PLAYERS; i += 1) {
    const d = await createDevice(env, `Load ${Math.random().toString(36).slice(2, 8)}`);
    if (i < STALE) await env.DB.prepare('delete from devices where id = ?').bind(d.deviceId).run();
    players.push(d);
  }
  await env.SCENES.put(INDEX_KEY, JSON.stringify({ schema: 1, scenes: Array.from({ length: PICTURES }, (_, k) => scene(k)) }), { httpMetadata: { contentType: 'application/json' } });
  for (let k = 0; k < PICTURES; k += 1) await env.SCENES.put(scene(k).file, new Uint8Array([1, 2, 3, 4]), { httpMetadata: { contentType: 'image/png' } });
  const codes = [];
  for (let k = 0; k < 5; k += 1) codes.push(await createRoom(env, 6));
  return { players, codes };
}

// One player's launch. Returns nothing; every answer is recorded under its path label.
async function launch(go, record, d, i, codes, stale) {
  const auth = { Authorization: `Device ${d.deviceId}.${d.deviceKey}` };
  const call = async (label, path, init) => { const res = await go(path, init); record(label, res.status); return res; };
  await call('GET /device', '/api/v1/device', { headers: auth });
  await call('GET /daily/today', '/api/v1/daily/today');
  await call('GET /daily/leaderboard (auth)', '/api/v1/daily/leaderboard?date=2026-12-24&limit=50&scope=global', { headers: auth });
  await call('GET /progress', '/api/v1/progress', { headers: auth });
  if (stale) await call('POST /device (re-register after bad_auth)', '/api/v1/device', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  for (let k = 0; k < PICTURES; k += 1) {
    const res = await call('GET /scenes/<picture>', `/scenes/${scene(k).file}`);
    await res.arrayBuffer();
  }
  if (i % 2 === 0) await call('POST /h2h/rooms', '/api/v1/h2h/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  else {
    const res = await call('GET /h2h/rooms/<code>/ws', `/api/v1/h2h/rooms/${codes[i % codes.length]}/ws`, { headers: { Upgrade: 'websocket' } });
    if (res.webSocket) { res.webSocket.accept(); res.webSocket.close(1000, 'bye'); }
  }
}

async function simulate(ipFor, spreadS) {
  const { players, codes } = await setup();
  const clock = { t: 0 };
  const stats = { units: new Map(), status: new Map() };
  const limits = { RL_PUBLIC: limiterFor('RL_PUBLIC', 600, 10, clock, stats), RL_REGISTER_IP: limiterFor('RL_REGISTER_IP', 120, 60, clock, stats), RL_ROOM_IP: limiterFor('RL_ROOM_IP', 120, 60, clock, stats), RL_DEVICE: limiterFor('RL_DEVICE', 30, 60, clock, stats) };
  const record = (label, status) => {
    const row = stats.status.get(label) || { n: 0, limited: 0, bad: 0 };
    row.n += 1;
    if (status === 429) row.limited += 1;
    if (status === 401) row.bad += 1;
    stats.status.set(label, row);
  };
  for (let i = 0; i < PLAYERS; i += 1) {
    clock.t = (i / PLAYERS) * spreadS;
    const go = (path, init = {}) => worker.fetch(new Request(`https://example.com${path}`, { ...init, headers: { 'cf-connecting-ip': ipFor(i), ...(init.headers || {}) } }), { ...env, ...limits }, ctx);
    await launch(go, record, players[i], i, codes, i < STALE);
  }
  return stats;
}

function table(title, stats) {
  const lines = [`\n${title}`, 'path | per player | total | 429s | 401s'];
  for (const [label, row] of stats.status) lines.push(`${label} | ${(row.n / PLAYERS).toFixed(2)} | ${row.n} | ${row.limited} | ${row.bad}`);
  lines.push('limiter units | total units | peak units in one window (limit)');
  const limit = { 'daily-today': 600, 'daily-board': 600, 'bad-auth': 600, 'room-ws': 600, 'scene-miss': 600, RL_REGISTER_IP: 120, RL_ROOM_IP: 120, RL_DEVICE: 30 };
  for (const [group, row] of stats.units) lines.push(`${group} | ${row.total} | ${row.peak} (${limit[group]})`);
  console.log(lines.join('\n'));
}

const v4 = () => '203.0.113.77';
const v6 = (i) => `2001:db8:5a:7:${(i + 1).toString(16)}::1`;
const flows = (stats, label) => stats.status.get(label) || { n: 0, limited: 0, bad: 0 };

describe('100 players behind one address', () => {
  for (const [name, ipFor] of [['IPv4 address', v4], ['IPv6 /64', v6]]) {
    for (const spread of [60, 10]) {
      it(`${name}, all arriving within ${spread} s`, async () => {
        const stats = await simulate(ipFor, spread);
        table(`${name}, 100 players within ${spread} s`, stats);
        for (const label of ['GET /daily/today', 'GET /daily/leaderboard (auth)', 'GET /scenes/<picture>', 'GET /h2h/rooms/<code>/ws']) {
          expect(flows(stats, label).limited, label).toBe(0);
        }
        expect(flows(stats, 'GET /progress').limited).toBe(0);
        // Registrations and room creations of new players share the per-address limits of 120 a minute: nobody is refused.
        expect(flows(stats, 'POST /device (re-register after bad_auth)').limited).toBe(0);
        expect(flows(stats, 'POST /h2h/rooms').limited).toBe(0);
      }, 120_000);
    }
  }
});
