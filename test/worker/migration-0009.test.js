import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers } from '../../src/worker/link.js';

// Migration 0009_friends_live.sql: the schema it leaves, and what it does to invitation rows
// stored before it ran.
const migration = env.TEST_MIGRATIONS.find((m) => m.name === '0009_friends_live.sql');

let serial = 0;
const newPlayer = async () => (await createDevice(env, `Migration Tester ${(serial += 1)}`)).playerId;
const columns = async (table) => (await env.DB.prepare(`pragma table_info(${table})`).all()).results;

function oldInvite(code, from, to, createdAt, consumedAt = null) {
  // Only the columns that existed before 0009; the ones it adds take their defaults, as they do
  // for every existing row when the migration runs.
  return env.DB.prepare('insert into h2h_invites (room_code, from_id, to_id, n, created_at, expires_at, consumed_at) values (?, ?, ?, 6, ?, ?, ?)')
    .bind(code, from, to, createdAt, createdAt + 600_000, consumedAt);
}

describe('migration 0009: schema', () => {
  it('adds the two privacy switches with their defaults (hidden, challengeable)', async () => {
    const byName = new Map((await columns('players')).map((c) => [c.name, c]));
    expect(byName.get('show_online')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '0' });
    expect(byName.get('allow_challenges')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '1' });
  });

  it('creates presence, removed with its player', async () => {
    const cols = await columns('presence');
    expect(cols.map((c) => c.name)).toEqual(['player_id', 'lease_until']);
    expect(cols[0].pk).toBe(1);
    expect(cols[1].notnull).toBe(1);
    const player = await newPlayer();
    await env.DB.prepare('insert into presence (player_id, lease_until) values (?, ?)').bind(player, 5).run();
    await env.DB.prepare('delete from players where id = ?').bind(player).run();
    expect((await env.DB.prepare('select count(*) as c from presence where player_id = ?').bind(player).first()).c).toBe(0);
  });

  it('gives h2h_invites its state columns and keeps the old ones', async () => {
    const cols = await columns('h2h_invites');
    expect(cols.map((c) => c.name)).toEqual([
      'room_code', 'from_id', 'to_id', 'n', 'created_at', 'expires_at', 'consumed_at', 'state', 'resolved_by', 'shown_at', 'updated_at',
    ]);
    expect(cols.find((c) => c.name === 'state')).toMatchObject({ notnull: 1, dflt_value: "'pending'" });
  });

  it('gives active_rooms a playing flag: a row written without it still means "in a match"', async () => {
    const cols = await columns('active_rooms');
    expect(cols.map((c) => c.name)).toEqual(['player_id', 'room_code', 'updated_at', 'playing']);
    expect(cols.find((c) => c.name === 'playing')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '1' });
    const player = await newPlayer();
    await env.DB.prepare('insert into active_rooms (player_id, room_code, updated_at) values (?, ?, 1)').bind(player, 'PLAY01').run();
    expect((await env.DB.prepare('select playing from active_rooms where player_id = ?').bind(player).first()).playing).toBe(1);
  });

  it('allows one open invite per pair and direction, and any number of closed ones', async () => {
    const [a, b] = [await newPlayer(), await newPlayer()];
    await oldInvite('OPEN01', a, b, 1000).run();
    await expect(oldInvite('OPEN02', a, b, 2000).run()).rejects.toThrow(/UNIQUE/i);
    await oldInvite('BACK01', b, a, 1000).run(); // the other direction is its own slot
    await env.DB.prepare("update h2h_invites set state = 'deferred' where room_code = 'OPEN01'").run();
    await expect(oldInvite('OPEN03', a, b, 3000).run()).rejects.toThrow(/UNIQUE/i);
    for (const [state, code] of [['declined', 'OPEN04'], ['canceled', 'OPEN05'], ['accepted', 'OPEN06']]) {
      await env.DB.prepare('update h2h_invites set state = ? where from_id = ? and to_id = ? and state in (\'pending\',\'deferred\')').bind(state, a, b).run();
      await oldInvite(code, a, b, 4000).run();
    }
    expect((await env.DB.prepare('select count(*) as c from h2h_invites where from_id = ? and to_id = ?').bind(a, b).first()).c).toBe(4);
  });
});

describe('migration 0009: invitations stored by the old code', () => {
  it('turns used invites into accepted and leaves only the newest unused one of a pair open', async () => {
    const [a, b, c] = [await newPlayer(), await newPlayer(), await newPlayer()];
    // Put the table back to "columns just added, index not yet made", with rows as the old code left them.
    await env.DB.prepare('drop index idx_h2h_invites_open').run();
    await env.DB.batch([
      oldInvite('USED01', a, b, 1000, 1500),
      oldInvite('USED02', a, b, 2000, 2500),
      oldInvite('STALE1', a, b, 3000),
      oldInvite('STALE2', a, b, 4000),
      oldInvite('NEWEST', a, b, 5000),
      oldInvite('TIEAAA', b, a, 7000),
      oldInvite('TIEBBB', b, a, 7000),
      oldInvite('SINGLE', a, c, 6000),
    ]);
    const statements = migration.queries.filter((q) => /^\s*(--[^\n]*\n\s*)*(UPDATE h2h_invites|CREATE UNIQUE INDEX)/i.test(q));
    expect(statements).toHaveLength(3);
    for (const sql of statements) await env.DB.prepare(sql).run();

    const rows = (await env.DB.prepare('select room_code, state, resolved_by, updated_at, consumed_at from h2h_invites where from_id in (?, ?)').bind(a, b).all()).results;
    const byCode = new Map(rows.map((r) => [r.room_code, r]));
    expect(byCode.get('USED01')).toMatchObject({ state: 'accepted', resolved_by: b, updated_at: 1500, consumed_at: 1500 });
    expect(byCode.get('USED02')).toMatchObject({ state: 'accepted', resolved_by: b, updated_at: 2500 });
    expect(byCode.get('STALE1')).toMatchObject({ state: 'canceled', resolved_by: null });
    expect(byCode.get('STALE2')).toMatchObject({ state: 'canceled', resolved_by: null });
    expect(byCode.get('NEWEST')).toMatchObject({ state: 'pending', resolved_by: null });
    expect(byCode.get('TIEAAA').state).toBe('canceled');
    expect(byCode.get('TIEBBB').state).toBe('pending');
    expect(byCode.get('SINGLE').state).toBe('pending');
    expect(rows).toHaveLength(8); // nothing is deleted
    const index = await env.DB.prepare("select sql from sqlite_master where type = 'index' and name = 'idx_h2h_invites_open'").first();
    expect(index.sql).toMatch(/UNIQUE INDEX idx_h2h_invites_open ON h2h_invites\(from_id, to_id\) WHERE state IN \('pending','deferred'\)/);
  });
});

describe('migration 0009: merging two players', () => {
  it('still works when both hold an open invite to, and from, the same friend', async () => {
    const [target, joining, friend] = [await newPlayer(), await newPlayer(), await newPlayer()];
    await env.DB.batch([
      oldInvite('TGTOUT', target, friend, 1000),
      oldInvite('JOIOUT', joining, friend, 2000),
      oldInvite('TGTINN', friend, target, 3000),
      oldInvite('JOIINN', friend, joining, 4000),
    ]);
    await mergePlayers(env, target, joining);
    expect(await env.DB.prepare('select id from players where id = ?').bind(joining).first()).toBeNull();
    const left = (await env.DB.prepare('select room_code from h2h_invites where from_id = ? or to_id = ? order by room_code').bind(target, target).all()).results.map((r) => r.room_code);
    expect(left).toEqual(['TGTINN', 'TGTOUT']);
    expect((await env.DB.prepare('select count(*) as c from h2h_invites where from_id = ? or to_id = ?').bind(joining, joining).first()).c).toBe(0);
  });

  it('moves an open invite that does not collide', async () => {
    const [target, joining, friend] = [await newPlayer(), await newPlayer(), await newPlayer()];
    await oldInvite('MOVEME', joining, friend, 1000).run();
    await mergePlayers(env, target, joining);
    expect((await env.DB.prepare("select from_id from h2h_invites where room_code = 'MOVEME'").first()).from_id).toBe(target);
  });
});

describe('migration 0009: the challenge route with the one-open-invite index', () => {
  it('challenging the same friend twice in a row still answers 200 both times', async () => {
    const a = await createDevice(env, 'Migration Host 1');
    const b = await createDevice(env, 'Migration Guest 1');
    await env.DB.batch([
      env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(a.playerId, b.playerId),
      env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(b.playerId, a.playerId),
    ]);
    for (let i = 0; i < 2; i += 1) {
      const res = await SELF.fetch('https://example.com/api/v1/h2h/challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Device ${a.deviceId}.${a.deviceKey}` },
        body: JSON.stringify({ friendId: b.playerId }),
      });
      expect(res.status).toBe(200);
    }
    const open = await env.DB.prepare("select count(*) as c from h2h_invites where from_id = ? and to_id = ? and state in ('pending','deferred')").bind(a.playerId, b.playerId).first();
    expect(open.c).toBe(1);
  });
});
