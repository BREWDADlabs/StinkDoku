import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import worker from '../../src/worker/index.js';

const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice(nickname) {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.11.0.${clientIp}` },
    body: JSON.stringify(nickname == null ? {} : { nickname }),
  });
  return res.json();
}

const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });
const del = (device) => SELF.fetch(`${BASE}/device`, { method: 'DELETE', headers: auth(device) });

async function playerIdOf(device) {
  const row = await env.DB.prepare('select player_id from devices where id = ?').bind(device.deviceId).first();
  return row.player_id;
}

describe('DELETE /device — "Delete my data"', () => {
  it('removes the whole player across every table and leaves other players untouched', async () => {
    const a = await newDevice('Happy Puffpaw 01');
    const b = await newDevice('Happy Puffpaw 02');
    const c = await newDevice('Happy Puffpaw 03');
    const pa = await playerIdOf(a);
    const pb = await playerIdOf(b);
    const pc = await playerIdOf(c);

    // Seed: A<->B and B<->C friendships (mutual edges), A's daily + platform +
    // link code + invite + a head-to-head match against B.
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', ?)").bind(pa, pb, now),
      env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', ?)").bind(pb, pa, now),
      env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', ?)").bind(pb, pc, now),
      env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', ?)").bind(pc, pb, now),
      env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)').bind(pa, '2026-11-02', now),
      env.DB.prepare('insert into daily_results (player_id, date, elapsed_ms, hints, mistakes, submitted_at) values (?, ?, ?, ?, ?, ?)').bind(pa, '2026-11-02', 5000, 0, 0, now + 5000),
      env.DB.prepare('insert into device_platforms (device_id, platform, platform_id_hash, updated_at) values (?, ?, ?, ?)').bind(a.deviceId, 'ios', 'deadbeef', now),
      env.DB.prepare('insert into link_codes (code, player_id, created_by, created_at, expires_at) values (?, ?, ?, ?, ?)').bind('ABCDEFGH', pa, a.deviceId, now, now + 600000),
      env.DB.prepare('insert into h2h_invites (room_code, from_id, to_id, n, created_at, expires_at) values (?, ?, ?, ?, ?, ?)').bind('INVITE1', pa, pb, 6, now, now + 600000),
      env.DB.prepare("insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, started_at, ended_at) values (?, ?, 6, 1, ?, ?, ?, 'solved', ?, ?)").bind(crypto.randomUUID(), 'MATCH01', pa, pb, pa, now, now + 10000),
    ]);

    const res = await del(a);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });

    // A is gone everywhere.
    expect((await env.DB.prepare('select count(*) as c from players where id = ?').bind(pa).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from devices where player_id = ?').bind(pa).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from device_platforms where device_id = ?').bind(a.deviceId).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from friends where player_id = ? or friend_id = ?').bind(pa, pa).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from daily_starts where player_id = ?').bind(pa).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from daily_results where player_id = ?').bind(pa).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from h2h_invites where from_id = ? or to_id = ?').bind(pa, pa).first()).c).toBe(0);
    expect((await env.DB.prepare('select count(*) as c from link_codes where player_id = ?').bind(pa).first()).c).toBe(0);

    // B and C survive, and their own friendship is untouched.
    expect((await env.DB.prepare('select count(*) as c from players where id = ?').bind(pb).first()).c).toBe(1);
    expect((await env.DB.prepare('select count(*) as c from players where id = ?').bind(pc).first()).c).toBe(1);
    expect((await env.DB.prepare('select count(*) as c from friends where player_id = ? and friend_id = ?').bind(pb, pc).first()).c).toBe(1);
    expect((await env.DB.prepare('select count(*) as c from friends where player_id = ? and friend_id = ?').bind(pc, pb).first()).c).toBe(1);

    // The shared match row survives with A's side anonymized, B's preserved.
    const match = await env.DB.prepare('select p1, p2, winner from h2h_matches where room_code = ?').bind('MATCH01').first();
    expect(match).toEqual({ p1: 'deleted', p2: pb, winner: 'deleted' });

    // A second call is a clean, idempotent 401 (the device is already gone).
    expect((await del(a)).status).toBe(401);
  });

  it('ends the player\'s open match room and anonymizes the just-written row', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');

    const created = await SELF.fetch(`${BASE}/h2h/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n: 6 }),
    });
    const { roomCode } = await created.json();
    const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));

    // Simulate two players already in a live match, tracked in active_rooms.
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('insert into active_rooms (player_id, room_code, updated_at) values (?, ?, ?)').bind(a.playerId, roomCode, now),
      env.DB.prepare('insert into active_rooms (player_id, room_code, updated_at) values (?, ?, ?)').bind(b.playerId, roomCode, now),
    ]);
    await runInDurableObject(stub, async (instance) => {
      const state = await instance.ctx.storage.get('state');
      state.phase = 'playing';
      state.startedAt = now - 5000;
      state.players = {
        p1: { deviceId: a.deviceId, playerId: a.playerId, nickname: 'A', connected: true, ready: false },
        p2: { deviceId: b.deviceId, playerId: b.playerId, nickname: 'B', connected: true, ready: false },
      };
      state.deadlines = { match: now + 60000 };
      await instance.ctx.storage.put('state', state);
    });

    const res = await SELF.fetch(`${BASE}/device`, {
      method: 'DELETE',
      headers: { Authorization: `Device ${a.deviceId}.${a.deviceKey}` },
    });
    expect(res.status).toBe(200);

    // The room finished the match for the opponent.
    const info = await stub.info();
    expect(info.phase).toBe('finished');

    const row = await env.DB.prepare('select p1, p2, winner, reason from h2h_matches where room_code = ?').bind(roomCode).first();
    expect(row).toMatchObject({ p1: 'deleted', p2: b.playerId, winner: b.playerId, reason: 'abandoned' });

    // The active_rooms rows are cleaned up by the player cascade.
    expect((await env.DB.prepare('select count(*) as c from active_rooms where player_id = ?').bind(a.playerId).first()).c).toBe(0);
  });

  it('rate-limits the delete with a dedicated binding (RL_DELETE)', async () => {
    const created = await createDevice(env, 'Puffy Snortwing 42');
    const deny = { limit: async () => ({ success: false }) };
    const permit = { limit: async () => ({ success: true }) };
    const fakeEnv = { DB: env.DB, RL_DEVICE: permit, RL_DELETE: deny, ROOM: env.ROOM };
    const res = await worker.fetch(new Request(`${BASE}/device`, {
      method: 'DELETE',
      headers: { Authorization: `Device ${created.deviceId}.${created.deviceKey}` },
    }), fakeEnv);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('rate_limited');
  });
});
