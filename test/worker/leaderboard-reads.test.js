// Leaderboard read cost (migration 0010, src/worker/board.js, docs/LEADERBOARD_READS.md).
//
// The fast queries must give the responses the old ones gave, the trigger-kept counters must stay equal to a
// GROUP BY whatever touches daily_results, and the saving itself (index used, rows read) is pinned so that a later
// change cannot quietly lose it.
import { publicNickname } from '../../src/worker/nickname.js';
import { honestLog } from './honestLog.js';
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { leaderboardRoute } from '../../src/worker/leaderboard.js';
import { dailySolution, dailySubmitRoute } from '../../src/worker/daily.js';
import { friendsList } from '../../src/worker/friends.js';
import { mergePlayers } from '../../src/worker/link.js';
import { adminNicknameResetRoute } from '../../src/worker/admin.js';
import { createDevice } from '../../src/worker/auth.js';
import { signToken } from '../../src/worker/token.js';
import { legacy, BOARD_BUCKET_MS } from '../../src/worker/board.js';
import { ADJUSTED_SQL, HINT_PENALTY_MS, MISTAKE_PENALTY_MS } from '../../src/shared/scoring.js';
import {
  BASE, authOf, boardRequest, legacyBoardBody, legacyPlayedToday, meteredEnv, seedBoard,
} from './board-helpers.js';

// The per-device rate limit (30 a minute) would stop these tests; everything else is the real environment.
const openEnv = { ...env, RL_DEVICE: { limit: async () => ({ success: true }) } };

const bodyOf = async (request, useEnv = openEnv) => {
  const res = await leaderboardRoute(request, useEnv);
  expect(res.status).toBe(200);
  return res.text();
};

const insertResult = (playerId, date, elapsedMs, hints, mistakes, submittedAt, flagged = 0) => env.DB.prepare(
  'insert into daily_results (player_id, date, elapsed_ms, hints, mistakes, submitted_at, flagged) values (?, ?, ?, ?, ?, ?, ?)'
).bind(playerId, date, elapsedMs, hints, mistakes, submittedAt, flagged).run();

/** Submits a solved race through the real route; the server clock says it took `elapsedMs`. */
async function submitRace(device, date, elapsedMs, { hints = 0, mistakes = 0, useEnv = openEnv } = {}) {
  const startAt = Date.parse(`${date}T12:00:00Z`);
  await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?) on conflict do nothing')
    .bind(device.playerId, date, startAt).run();
  const startToken = await signToken(env.TOKEN_SECRET, device.deviceId, date, startAt);
  const dragons = await dailySolution(env, date);
  return dailySubmitRoute(new Request(`${BASE}/daily/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authOf(device) },
    body: JSON.stringify({ date, startToken, dragons, hints, mistakes, log: honestLog(dragons, hints, mistakes) }),
  }), useEnv, startAt + elapsedMs);
}

/** Every view of one day's board that the tests compare: who asks, which board, how many rows. */
function views(viewers) {
  const list = [{}, { limit: 1 }, { limit: 10 }, { limit: 100 }];
  for (const viewer of viewers) {
    list.push({ viewer }, { viewer, scope: 'friends' }, { viewer, scope: 'friends', limit: 3 });
  }
  return list;
}

describe('responses are the ones the old queries gave', () => {
  it('byte for byte on generated data with flagged rows, banned players and rows tied on one to four sort keys', async () => {
    const date = '2026-03-01';
    const board = await seedBoard(env, { date, R: 150, tag: 'eq', bannedShare: 0.04 });
    // Rows that tie on the ranked time, then also on the raw time, then on everything but the submit moment.
    const extra = [];
    // A stranger sees a typed nickname as a name hashed from the player id (34 x 34 x 100 names), so a random device can by
    // chance share its public name with a legitimate player on the board and the "name is absent" checks below would blame
    // the Worker for it. Draw each twin's device again until its public name is its own.
    const taken = new Set((await env.DB.prepare('select id, nickname from players').all()).results.map((row) => publicNickname(row.id, row.nickname)));
    for (let i = 0; i < 8; i++) {
      let device = await createDevice(env, `eq tie ${i}`);
      while (taken.has(publicNickname(device.playerId, `eq tie ${i}`))) device = await createDevice(env, `eq tie ${i}`);
      taken.add(publicNickname(device.playerId, `eq tie ${i}`));
      extra.push(device);
    }
    await insertResult(extra[0].playerId, date, 30_000, 1, 0, 50); // ranked 40 s
    await insertResult(extra[1].playerId, date, 35_000, 0, 1, 40); // ranked 40 s, slower raw time
    await insertResult(extra[2].playerId, date, 40_000, 0, 0, 30); // ranked 40 s, slowest raw time
    await insertResult(extra[3].playerId, date, 30_000, 0, 2, 20); // ranked 40 s, raw 30 s, more mistakes than extra[0]
    await insertResult(extra[4].playerId, date, 30_000, 1, 0, 10); // equal to extra[0] but sent earlier
    await insertResult(extra[5].playerId, date, 30_000, 1, 0, 5, 1); // flagged twin
    await insertResult(extra[6].playerId, date, 30_000, 1, 0, 7); // banned twin
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(extra[6].playerId).run();
    await insertResult(extra[7].playerId, date, 20_000, 0, 0, 1); // the leader

    const everyone = [...board.viewers, ...extra.slice(0, 5)];
    for (const view of views(everyone)) {
      const got = await bodyOf(boardRequest(date, view));
      expect(got, JSON.stringify({ ...view, viewer: view.viewer && view.viewer.nickname })).toBe(await legacyBoardBody(env, date, view));
    }
    // The hand-made ties come out in the documented order.
    const names = JSON.parse(await bodyOf(boardRequest(date, { limit: 100 }))).entries.map((e) => e.nickname);
    // A signed-out viewer sees every typed name as the player's public name.
    const pub = (i) => publicNickname(extra[i].playerId, `eq tie ${i}`);
    const order = [7, 4, 0, 3, 1, 2].map((i) => names.indexOf(pub(i)));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(names).not.toContain(pub(5));
    expect(names).not.toContain(pub(6));
    // A day with no results.
    expect(await bodyOf(boardRequest('2026-03-09'))).toBe('{"date":"2026-03-09","scope":"global","total":0,"entries":[],"me":null}');
  });

  it('on data full of rows tied on all five sort keys: same totals, ranks and times; only tied nicknames may swap', async () => {
    const date = '2026-03-02';
    const board = await seedBoard(env, { date, R: 200, tag: 'tie', ties: true, bannedShare: 0.05, seedNo: 3 });
    const rows = (await env.DB.prepare(
      'select p.nickname as nickname, r.submitted_at as at from daily_results r join players p on p.id = r.player_id where r.date = ?'
    ).bind(date).all()).results;
    const sentAt = new Map(rows.map((row) => [row.nickname, row.at]));
    // An entry without its nickname but with its submit moment: all five sort keys and everything shown.
    const keyed = (body) => body.entries.map(({ nickname, ...shown }) => ({ ...shown, at: sentAt.get(nickname) }));

    let fullTies = 0;
    for (const view of views(board.viewers)) {
      const got = JSON.parse(await bodyOf(boardRequest(date, view)));
      const old = JSON.parse(await legacyBoardBody(env, date, view));
      expect({ ...got, entries: keyed(got) }).toEqual({ ...old, entries: keyed(old) });
      const seen = new Set();
      for (const entry of keyed(got)) {
        const key = JSON.stringify(entry, ['adjustedMs', 'elapsedMs', 'mistakes', 'hints', 'at']);
        if (seen.has(key)) fullTies += 1;
        seen.add(key);
      }
      // Both list the same players whenever the cut-off does not fall inside a group of fully tied rows.
      if (got.entries.length === got.total) {
        expect(got.entries.map((e) => e.nickname).sort()).toEqual(old.entries.map((e) => e.nickname).sort());
      }
    }
    expect(fullTies).toBeGreaterThan(20); // the data really has what this test is about
  });

  it('race submit: rank and total equal the old rank query, for a new result, a flagged one and a repeat', async () => {
    const date = '2026-03-03';
    await seedBoard(env, { date, R: 120, tag: 'sub', bannedShare: 0.05, seedNo: 5 });
    const cases = [
      { elapsedMs: 61_234, hints: 1, mistakes: 2, flagged: false },
      { elapsedMs: 20_000, hints: 0, mistakes: 0, flagged: false }, // near the top
      { elapsedMs: 900_000, hints: 3, mistakes: 9, flagged: false }, // last
      { elapsedMs: 10_000, hints: 0, mistakes: 0, flagged: true }, // suspiciously fast: saved, flagged, not on the board
    ];
    for (const [i, c] of cases.entries()) {
      const device = await createDevice(env, `sub racer ${i}`);
      const res = await submitRace(device, date, c.elapsedMs, c);
      expect(res.status).toBe(200);
      const body = await res.json();
      const saved = await env.DB.prepare('select elapsed_ms, hints, mistakes, submitted_at, flagged from daily_results where player_id = ? and date = ?')
        .bind(device.playerId, date).first();
      expect(saved).toMatchObject({ elapsed_ms: c.elapsedMs, hints: c.hints, mistakes: c.mistakes, flagged: c.flagged ? 1 : 0 });
      const old = await legacy.rank(env, date, saved, null);
      expect({ rank: body.rank, total: body.total, flagged: body.flagged }).toEqual({ ...old, flagged: c.flagged });
      // The same race sent again: 409 with the saved result and the same place.
      const again = await submitRace(device, date, c.elapsedMs + 5000, c);
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ rank: old.rank, total: old.total, elapsedMs: c.elapsedMs });
    }
  });

  it('Friends screen: "raced today" marks the same friends as the old query', async () => {
    const date = '2026-03-04';
    const board = await seedBoard(env, { date, R: 100, tag: 'fr', bannedShare: 0.05, seedNo: 7 });
    let marked = 0;
    for (const viewer of board.viewers) {
      const list = await friendsList(env, viewer.playerId, date);
      const old = new Set(await legacyPlayedToday(env, viewer.playerId, date));
      expect(list.length).toBeGreaterThan(0);
      for (const friend of list) expect(friend.playedToday, friend.nickname).toBe(old.has(friend.id));
      marked += list.filter((friend) => friend.playedToday).length;
    }
    expect(marked).toBeGreaterThan(3);
  });
});

describe('the counters of migration 0010 equal a GROUP BY', () => {
  const adjusted = `(elapsed_ms + hints * ${HINT_PENALTY_MS} + mistakes * ${MISTAKE_PENALTY_MS})`;
  async function expectCounters(label) {
    const all = async (sql) => (await env.DB.prepare(sql).all()).results;
    expect(await all('select date, total from daily_board_totals where total <> 0 order by date'), label)
      .toEqual(await all('select date, count(*) as total from daily_results where flagged = 0 group by date order by date'));
    expect(await all('select date, bucket, n from daily_board_buckets where n <> 0 order by date, bucket'), label)
      .toEqual(await all(`select date, ${adjusted} / ${BOARD_BUCKET_MS} as bucket, count(*) as n from daily_results where flagged = 0 group by 1, 2 order by 1, 2`));
    expect(await all('select * from daily_board_buckets where n < 0'), label).toEqual([]);
    expect(await all('select * from daily_board_totals where total < 0'), label).toEqual([]);
  }
  // The routes agree with the old queries for these viewers (so the counters are not just equal, they are used right).
  async function expectBoard(date, viewers, label) {
    for (const viewer of [null, ...viewers]) {
      expect(await bodyOf(boardRequest(date, { viewer })), label).toBe(await legacyBoardBody(env, date, { viewer }));
    }
  }

  it('after inserts, flag flips, time changes, deletes, Delete my data, a device-link merge and a ban', async () => {
    const date = '2026-03-05';
    const other = '2026-03-06';
    const board = await seedBoard(env, { date, R: 60, tag: 'cnt', seedNo: 9 });
    const watch = board.viewers.slice(0, 2);
    await expectCounters('after seeding');

    // Race submits through the real route: a normal one, a flagged one, a repeat (no second row).
    const racers = [];
    for (let i = 0; i < 4; i++) racers.push(await createDevice(env, `cnt racer ${i}`));
    expect((await submitRace(racers[0], date, 61_234, { hints: 1, mistakes: 2 })).status).toBe(200);
    expect((await submitRace(racers[1], date, 61_999, { hints: 1, mistakes: 2 })).status).toBe(200); // same 3-second band
    expect((await submitRace(racers[2], date, 9_000)).status).toBe(200); // flagged
    expect((await submitRace(racers[0], date, 70_000)).status).toBe(409);
    expect((await submitRace(racers[3], other, 45_000)).status).toBe(200); // a day with a single result
    await expectCounters('after submits');
    await expectBoard(date, watch, 'after submits');

    // Flag flips both ways, a time change that moves a row to another band, and one that changes nothing counted.
    const set = (sql, ...binds) => env.DB.prepare(sql).bind(...binds).run();
    await set('update daily_results set flagged = 1 where player_id = ? and date = ?', racers[1].playerId, date);
    await set('update daily_results set flagged = 0 where player_id = ? and date = ?', racers[2].playerId, date);
    await set('update daily_results set elapsed_ms = ?, hints = ? where player_id = ? and date = ?', 45_000, 2, racers[0].playerId, date);
    await set('update daily_results set client_ms = 1 where date = ?', date);
    await expectCounters('after updates');
    await set('update daily_results set flagged = 1 where player_id = ? and date = ?', racers[2].playerId, date);
    await set('update daily_results set elapsed_ms = elapsed_ms + 1 where player_id = ? and date = ?', racers[2].playerId, date); // flagged stays flagged
    await expectCounters('after updates of a flagged row');

    // Plain deletes: an unflagged row, a flagged row, the only row of a day.
    await set('delete from daily_results where player_id = ? and date = ?', racers[0].playerId, date);
    await set('delete from daily_results where player_id = ? and date = ?', racers[2].playerId, date);
    await set('delete from daily_results where player_id = ?', racers[3].playerId);
    await expectCounters('after deletes');
    expect((await env.DB.prepare('select total from daily_board_totals where date = ?').bind(other).first()).total).toBe(0);
    expect(JSON.parse(await bodyOf(boardRequest(other))).total).toBe(0);

    // Delete my data: the real route deletes the player and the results go with it by cascade.
    const leaver = board.viewers[2];
    const before = JSON.parse(await bodyOf(boardRequest(date))).total;
    const gone = await SELF.fetch(`${BASE}/device`, { method: 'DELETE', headers: authOf(leaver) });
    expect(await gone.json()).toEqual({ deleted: true });
    expect((await env.DB.prepare('select count(*) as c from daily_results where player_id = ?').bind(leaver.playerId).first()).c).toBe(0);
    await expectCounters('after Delete my data');
    expect(JSON.parse(await bodyOf(boardRequest(date))).total).toBe(before - 1);
    await expectBoard(date, watch, 'after Delete my data');

    // Device-link merge: the joining player's rows are inserted for, or replace, the target's, then are deleted.
    const target = await createDevice(env, 'cnt target');
    const join = await createDevice(env, 'cnt join');
    await insertResult(target.playerId, date, 80_000, 0, 0, 100); // worse than the joiner's: replaced
    await insertResult(join.playerId, date, 50_000, 1, 0, 200);
    await insertResult(target.playerId, other, 40_000, 0, 0, 300); // better than the joiner's: kept
    await insertResult(join.playerId, other, 70_000, 0, 0, 400);
    await insertResult(join.playerId, '2026-03-07', 33_000, 0, 1, 500); // only the joiner raced: moved
    await insertResult(join.playerId, '2026-03-08', 12_000, 0, 0, 600, 1); // flagged, moved
    await expectCounters('before the merge');
    await mergePlayers(env, target.playerId, join.playerId);
    const merged = (await env.DB.prepare('select date, elapsed_ms, flagged from daily_results where player_id = ? order by date').bind(target.playerId).all()).results;
    expect(merged).toEqual([
      { date, elapsed_ms: 50_000, flagged: 0 },
      { date: other, elapsed_ms: 40_000, flagged: 0 },
      { date: '2026-03-07', elapsed_ms: 33_000, flagged: 0 },
      { date: '2026-03-08', elapsed_ms: 12_000, flagged: 1 },
    ]);
    expect((await env.DB.prepare('select count(*) as c from daily_results where player_id = ?').bind(join.playerId).first()).c).toBe(0);
    await expectCounters('after the merge');
    await expectBoard(date, [...watch, target], 'after the merge');

    // A ban through the admin route: daily_results is untouched, so the counters still count the banned player's
    // row and the queries take it out. The board loses exactly that player.
    const total = JSON.parse(await bodyOf(boardRequest(date))).total;
    const banned = board.viewers[3];
    const res = await adminNicknameResetRoute(new Request(`${BASE}/admin/nicknames/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin-token' },
      body: JSON.stringify({ deviceId: banned.deviceId, ban: true }),
    }), { ...env, ADMIN_TOKEN: 'test-admin-token' });
    expect(await res.json()).toEqual({ reset: 1, banned: 1 });
    await expectCounters('after a ban');
    expect(JSON.parse(await bodyOf(boardRequest(date))).total).toBe(total - 1);
    await expectBoard(date, [...watch, target], 'after a ban');
    // Everyone left on the board has the rank the old query gives.
    const left = (await env.DB.prepare(
      'select r.elapsed_ms, r.hints, r.mistakes, r.submitted_at from daily_results r join players p on p.id = r.player_id where r.date = ? and r.flagged = 0 and p.banned = 0'
    ).bind(date).all()).results;
    expect(left.length).toBe(total - 1);
    const { dailyRank } = await import('../../src/worker/daily.js');
    for (const row of left) expect(await dailyRank(env, date, row)).toEqual(await legacy.rank(env, date, row, null));
  });
});

describe('the saving is pinned', () => {
  const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith('0010_'));
  const sql = migration.queries.join('\n');

  it('migration 0010 uses the penalties of ADJUSTED_SQL (10000 per hint, 5000 per mistake) and the 3-second band', () => {
    expect([HINT_PENALTY_MS, MISTAKE_PENALTY_MS]).toEqual([10_000, 5_000]);
    expect(ADJUSTED_SQL).toBe('(r.elapsed_ms + r.hints * 10000 + r.mistakes * 5000)');
    const as = (prefix) => ADJUSTED_SQL.replaceAll('r.', prefix);
    // The index expression is ADJUSTED_SQL without the table alias.
    expect(sql).toContain(`ON daily_results (date, flagged, ${as('')}, elapsed_ms, mistakes, hints, submitted_at, player_id)`);
    // Every ranked time the migration computes is that expression (bare, NEW. or OLD.), and it is always put in a band.
    const uses = sql.match(/\((?:NEW\.|OLD\.)?elapsed_ms \+[^)]*\)(?: \/ \d+)?/g);
    const count = (text) => uses.filter((use) => use === text).length;
    expect(count(as(''))).toBe(1); // the index
    expect(count(`${as('')} / ${BOARD_BUCKET_MS}`)).toBe(1); // the backfill
    expect(count(`${as('NEW.')} / ${BOARD_BUCKET_MS}`)).toBe(2); // insert, update (new row)
    expect(count(`${as('OLD.')} / ${BOARD_BUCKET_MS}`)).toBe(2); // delete, update (old row)
    expect(uses).toHaveLength(6);
    expect(sql).not.toMatch(/elapsed_ms\s*\+(?! hints \* 10000 \+ mistakes \* 5000\)| NEW\.hints \* 10000 \+ NEW\.mistakes \* 5000\)| OLD\.hints \* 10000 \+ OLD\.mistakes \* 5000\))/);
    // It adds; it never drops or rewrites what the current Worker uses.
    expect(sql).not.toMatch(/\b(drop|alter)\b/i);
    expect(sql).not.toMatch(/\bdelete\s+from\b/i);
  });

  it('the top-50 query walks idx_daily_results_board_adj as a covering index (no sort, no table rows)', async () => {
    const date = '2026-03-10';
    await seedBoard(env, { date, R: 80, tag: 'plan', seedNo: 11 });
    const { env: metered, m } = meteredEnv(env);
    await bodyOf(boardRequest(date), metered);
    const top = m.log.find((entry) => /order by/i.test(entry.sql));
    const plan = (await env.DB.prepare(`explain query plan ${top.sql}`).bind(...top.binds).all()).results.map((row) => row.detail);
    expect(plan.join('\n')).toMatch(/USING COVERING INDEX idx_daily_results_board_adj \(date=\? AND flagged=\?\)/);
    expect(plan.join('\n')).not.toMatch(/TEMP B-TREE/);
    // The count and the rank read the counters, the banned players' index and a range of the same index.
    const signedIn = meteredEnv(env);
    await bodyOf(boardRequest(date, { viewer: (await seedBoard(env, { date: '2026-03-11', R: 10, tag: 'plan2' })).viewers[0] }), signedIn.env);
    const rank = signedIn.m.log.find((entry) => /daily_board_buckets/.test(entry.sql));
    const rankPlan = (await env.DB.prepare(`explain query plan ${rank.sql}`).bind(...rank.binds).all()).results.map((row) => row.detail).join('\n');
    expect(rankPlan).toMatch(/daily_board_buckets USING PRIMARY KEY \(date=\? AND bucket<\?\)/);
    expect(rankPlan).toMatch(/USING COVERING INDEX idx_daily_results_board_adj \(date=\? AND flagged=\? AND <expr>>\? AND <expr><\?\)/);
    expect(rankPlan).toMatch(/USING COVERING INDEX idx_players_banned/);
    expect(rankPlan).not.toMatch(/SCAN (r|daily_results)\b/); // never the whole day
  });

  it('rows read at 300 results: everyone view under 400, friends view under 150 (about 2,000 and 900 without migration 0010)', async () => {
    const date = '2026-03-12';
    const board = await seedBoard(env, { date, R: 300, tag: 'cost', seedNo: 13, otherDays: 2 });
    const { env: metered, m, reset } = meteredEnv(env);
    const viewer = board.viewers[0];

    await bodyOf(boardRequest(date, { viewer }), metered);
    const everyone = m.read;
    reset();
    await bodyOf(boardRequest(date, { viewer, scope: 'friends' }), metered);
    const friends = m.read;
    reset();
    // The fallback queries on the same data, for scale. (They gain from the index of migration 0010 here; on a
    // database without it the same request reads about 2,000 rows.)
    await legacyBoardBody(metered, date, { viewer });
    const old = m.read;

    expect(everyone).toBeLessThan(400);
    expect(friends).toBeLessThan(150);
    expect(old).toBeGreaterThan(1000);
  });
});
