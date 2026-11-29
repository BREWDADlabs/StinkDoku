import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

describe('D1 schema (0001_init.sql + 0004_link_devices.sql)', () => {
  it('creates the identity tables', async () => {
    const { results } = await env.DB.prepare(
      "select name from sqlite_master where type='table' order by name"
    ).all();
    const names = results.map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining(['players', 'devices', 'daily_puzzles', 'daily_starts', 'daily_results', 'link_codes', 'friends'])
    );
  });

  it('devices is a thin handle that points at a player', async () => {
    const { results } = await env.DB.prepare('pragma table_info(devices)').all();
    expect(results.map((r) => r.name)).toEqual([
      'id', 'key_hash', 'created_at', 'last_seen_at', 'player_id', 'platform',
    ]);
  });

  it('deleting a player cascades to its devices, starts and results', async () => {
    const created = await createDevice(env, 'Puffy Snortwing 42');
    await env.DB.prepare(
      'insert into daily_starts (player_id,date,started_at) values (?,?,?)'
    ).bind(created.playerId, '2026-11-02', 1).run();
    await env.DB.prepare(
      'insert into daily_results (player_id,date,elapsed_ms,submitted_at) values (?,?,?,?)'
    ).bind(created.playerId, '2026-11-02', 5000, 6).run();

    await env.DB.prepare('delete from players where id=?').bind(created.playerId).run();

    const devices = await env.DB.prepare('select count(*) as c from devices where player_id=?').bind(created.playerId).first();
    const starts = await env.DB.prepare('select count(*) as c from daily_starts where player_id=?').bind(created.playerId).first();
    const results = await env.DB.prepare('select count(*) as c from daily_results where player_id=?').bind(created.playerId).first();
    expect(devices.c).toBe(0);
    expect(starts.c).toBe(0);
    expect(results.c).toBe(0);
  });
});
