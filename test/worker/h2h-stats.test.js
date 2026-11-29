import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';

async function addMatch({ p1, p2, winner, reason, endedAt }) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    'insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, started_at, ended_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, 'TEST01', 6, 1, p1, p2, winner, reason, endedAt - 1000, endedAt).run();
  return id;
}

describe('GET /api/v1/h2h/stats', () => {
  it('reports wins/losses and the recent matches (most recent first)', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    await addMatch({ p1: a.playerId, p2: b.playerId, winner: a.playerId, reason: 'solved', endedAt: 1000 });
    await addMatch({ p1: a.playerId, p2: b.playerId, winner: b.playerId, reason: 'out_of_hearts', endedAt: 2000 });
    await addMatch({ p1: a.playerId, p2: b.playerId, winner: null, reason: 'timeout', endedAt: 3000 });

    const auth = { Authorization: `Device ${a.deviceId}.${a.deviceKey}` };
    const res = await SELF.fetch(`${BASE}/h2h/stats`, { headers: auth });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.wins).toBe(1);
    expect(body.losses).toBe(1);
    expect(body.recent).toHaveLength(3);
    expect(body.recent[0]).toMatchObject({ won: false, reason: 'timeout', endedAt: 3000 });
    expect(body.recent[0].opponent).toBe(b.nickname);
    expect(body.recent[2]).toMatchObject({ won: true, reason: 'solved' });

    const me = await (await SELF.fetch(`${BASE}/device`, { headers: auth })).json();
    expect(me.h2h).toEqual({ wins: 1, losses: 1 });
  });

  it('requires auth', async () => {
    expect((await SELF.fetch(`${BASE}/h2h/stats`)).status).toBe(401);
  });

  it('anonymizes h2h rows when the device is deleted', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const id = await addMatch({ p1: a.playerId, p2: b.playerId, winner: a.playerId, reason: 'solved', endedAt: 1000 });
    const auth = { Authorization: `Device ${a.deviceId}.${a.deviceKey}` };
    expect((await SELF.fetch(`${BASE}/device`, { method: 'DELETE', headers: auth })).status).toBe(200);
    const row = await env.DB.prepare('select p1, p2, winner from h2h_matches where id = ?').bind(id).first();
    expect(row).toEqual({ p1: 'deleted', p2: b.playerId, winner: 'deleted' });
  });
});
