// Rollout order (docs/LEADERBOARD_READS.md): the Worker may be deployed before migration 0010 is applied.
// Without 0010 the counter tables do not exist; board.js then answers with the old queries (`orLegacy`). These tests
// take 0010 away again and check that every route gives the same response as with it.
//
// In its own file because it drops tables: nothing else may run against this database in between. `afterAll` puts
// 0010 back in case the test runtime ever shares one database between files.
import { honestLog } from './honestLog.js';
import { env, applyD1Migrations } from 'cloudflare:test';
import { describe, it, expect, afterAll } from 'vitest';
import { leaderboardRoute } from '../../src/worker/leaderboard.js';
import { dailySolution, dailySubmitRoute } from '../../src/worker/daily.js';
import { friendsListRoute } from '../../src/worker/friends.js';
import { createDevice } from '../../src/worker/auth.js';
import { signToken } from '../../src/worker/token.js';
import { legacy } from '../../src/worker/board.js';
import {
  BASE, MIGRATION_0010_DROPS, authOf, boardRequest, legacyBoardBody, meteredEnv, seedBoard,
} from './board-helpers.js';

const openEnv = { ...env, RL_DEVICE: { limit: async () => ({ success: true }) } };
const NOW = Date.parse('2026-04-01T18:00:00Z');
const DATE = '2026-04-01';

async function submitRace(device, elapsedMs, body = {}) {
  const startAt = Date.parse(`${DATE}T12:00:00Z`);
  await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?) on conflict do nothing')
    .bind(device.playerId, DATE, startAt).run();
  const startToken = await signToken(env.TOKEN_SECRET, device.deviceId, DATE, startAt);
  const dragons = await dailySolution(env, DATE);
  return dailySubmitRoute(new Request(`${BASE}/daily/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authOf(device) },
    body: JSON.stringify({ date: DATE, startToken, dragons, hints: 0, mistakes: 0, log: honestLog(dragons), ...body }),
  }), openEnv, startAt + elapsedMs);
}

const has0010 = async () => (await env.DB.prepare(
  "select count(*) as c from sqlite_master where name in ('daily_board_totals', 'daily_board_buckets', 'idx_daily_results_board_adj', 'idx_players_banned') or name like 'daily_results_board_a%'"
).first()).c;

afterAll(async () => {
  // Re-create what the test dropped (the migration is written to be safe to run again and backfills the counters).
  const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith('0010_'));
  for (const query of migration.queries) await env.DB.prepare(query).run();
});

describe('a Worker deployed before migration 0010 is applied', () => {
  it('gives the same responses without the counter tables, triggers and indexes as with them', async () => {
    const board = await seedBoard(env, { date: DATE, R: 120, tag: 'nomig', ties: false, bannedShare: 0.05, seedNo: 17 });
    const racer = await createDevice(env, 'nomig racer');
    expect((await submitRace(racer, 61_234, { hints: 1, mistakes: 2 })).status).toBe(200);

    // Every route that reads what migration 0010 adds, for every kind of viewer.
    const snapshot = async () => {
      const out = {};
      const name = (view) => `${view.scope || 'global'} ${view.viewer ? view.viewer.nickname : 'signed out'} limit ${view.limit ?? 'default'}`;
      const list = [{}, { limit: 5 }];
      for (const viewer of [...board.viewers, racer]) list.push({ viewer }, { viewer, scope: 'friends' });
      for (const view of list) {
        const res = await leaderboardRoute(boardRequest(DATE, view), openEnv);
        out[`board ${name(view)}`] = `${res.status} ${await res.text()}`;
      }
      for (const viewer of board.viewers.slice(0, 3)) {
        const res = await friendsListRoute(new Request(`${BASE}/friends`, { headers: authOf(viewer) }), openEnv, NOW);
        const body = await res.json();
        out[`friends ${viewer.nickname}`] = `${res.status} ${JSON.stringify(body.friends)}`;
      }
      // The race sent again: 409 with the saved result, its rank and the total.
      const again = await submitRace(racer, 99_000);
      out['submit again'] = `${again.status} ${await again.text()}`;
      return out;
    };

    expect(await has0010()).toBe(8);
    const withMigration = await snapshot();
    expect(Object.keys(withMigration).length).toBe(22);
    // The fast path really ran: nothing fell back, so no old count over the whole day was needed.
    expect(withMigration['board global signed out limit default']).toBe(`200 ${await legacyBoardBody(env, DATE)}`);

    // Take migration 0010 away: this is the database a Worker deployed first would meet.
    for (const drop of MIGRATION_0010_DROPS) await env.DB.prepare(drop).run();
    expect(await has0010()).toBe(0);

    const without = await snapshot();
    expect(without).toEqual(withMigration);

    // The fallback is the old query, and it is taken because the fast one failed on the missing table.
    const { env: metered, m } = meteredEnv(env);
    await expect(env.DB.prepare('select total from daily_board_totals').all()).rejects.toThrow(/no such table/);
    const res = await leaderboardRoute(boardRequest(DATE, { viewer: board.viewers[0] }), metered);
    expect(res.status).toBe(200);
    const statements = m.log.map((entry) => entry.sql);
    expect(statements.some((sql) => /daily_board_totals/.test(sql))).toBe(false); // the failed tries are never metered
    expect(statements.filter((sql) => /from daily_results r\s+join players p on p\.id = r\.player_id/.test(sql))).toHaveLength(3);

    // A new race still goes in (no triggers, no counters) and gets the place the old query gives.
    const late = await createDevice(env, 'nomig late racer');
    const submitted = await submitRace(late, 47_000, { hints: 1 });
    expect(submitted.status).toBe(200);
    const body = await submitted.json();
    const saved = await env.DB.prepare('select elapsed_ms, hints, mistakes, submitted_at from daily_results where player_id = ? and date = ?')
      .bind(late.playerId, DATE).first();
    expect({ rank: body.rank, total: body.total }).toEqual(await legacy.rank(env, DATE, saved, null));
    expect(body.total).toBe(JSON.parse(withMigration['board global signed out limit default'].slice(4)).total + 1);
  });

  it('an error that is not a missing table or index is not swallowed', async () => {
    const broken = {
      ...openEnv,
      DB: { prepare: (sql) => { if (/daily_board_/.test(sql)) throw new Error('D1_ERROR: disk I/O error'); return env.DB.prepare(sql); } },
    };
    await expect(leaderboardRoute(boardRequest(DATE), broken)).rejects.toThrow(/disk I\/O error/);
  });
});
