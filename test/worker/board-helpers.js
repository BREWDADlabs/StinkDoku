// Shared by the leaderboard read-cost tests (leaderboard-reads, leaderboard-no-migration). Not a test file itself.
import { friendIdsOf, publicNickname } from '../../src/worker/nickname.js';
import { createDevice } from '../../src/worker/auth.js';
import { legacy } from '../../src/worker/board.js';
import { adjustedMs, penaltyMs } from '../../src/shared/scoring.js';

export const BASE = 'https://example.com/api/v1';
export const authOf = (viewer) => ({ Authorization: `Device ${viewer.deviceId}.${viewer.deviceKey}` });

// Seeded random numbers, so every run sees the same data.
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * An `env` whose DB adds up D1's own `meta.rows_read` / `meta.rows_written` and remembers every statement, and whose
 * per-device rate limit always allows (the tests call the same device many times a minute).
 */
export function meteredEnv(env) {
  const m = { read: 0, written: 0, log: [] };
  const note = (sql, binds, meta) => {
    m.read += meta.rows_read;
    m.written += meta.rows_written;
    m.log.push({ sql, binds, read: meta.rows_read, written: meta.rows_written });
  };
  const wrap = (stmt, sql, binds = []) => ({
    raw: stmt,
    sql,
    binds,
    bind: (...values) => wrap(stmt.bind(...values), sql, values),
    all: async () => { const r = await stmt.all(); note(sql, binds, r.meta); return r; },
    run: async () => { const r = await stmt.run(); note(sql, binds, r.meta); return r; },
    first: async (column) => {
      const r = await stmt.all();
      note(sql, binds, r.meta);
      const row = r.results[0] ?? null;
      return column ? (row ? row[column] : null) : row;
    },
  });
  const DB = {
    prepare: (sql) => wrap(env.DB.prepare(sql), sql),
    batch: async (list) => {
      const out = await env.DB.batch(list.map((s) => s.raw));
      out.forEach((r, i) => note(list[i].sql, list[i].binds, r.meta));
      return out;
    },
  };
  const reset = () => { m.read = 0; m.written = 0; m.log = []; };
  return { env: { ...env, DB, RL_DEVICE: { limit: async () => ({ success: true }) } }, m, reset };
}

async function runAll(env, statements) {
  for (let i = 0; i < statements.length; i += 50) await env.DB.batch(statements.slice(i, i + 50).map((s) => env.DB.prepare(s)));
}

/**
 * Fills one day's board: `R` results among `P` players, about 2% flagged, `bannedShare` of the players banned, three
 * mutual friends drawn per player. `ties: true` rounds times and submit moments so that many rows are equal on some
 * or all of the five sort keys. Seven players are real devices that can sign in:
 *   viewers[0..3] raced (not flagged, not banned), viewers[4] raced but is flagged, viewers[5] did not race,
 *   viewers[6] raced and is banned.
 * `otherDays` more days get the same number of results, so "the day" is never the whole table.
 */
export async function seedBoard(env, { date, R, tag, seedNo = 1, ties = false, bannedShare = 0.01, otherDays = 1 }) {
  const rnd = rng(seedNo * 7919 + R);
  const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  const pick = (cum) => { const x = rnd(); let i = 0; while (i < cum.length && x >= cum[i]) i += 1; return i; };
  const P = R * 2 + 20;
  const created = 1_700_000_000_000;

  const viewers = [];
  for (let i = 0; i < 7; i++) viewers.push(await createDevice(env, `${tag} viewer ${i}`, created));
  const ids = viewers.map((v) => v.playerId);
  const banned = new Set([ids[6]]);
  const rows = [];
  for (let i = ids.length; i < P; i++) {
    const id = `${tag}-${String(i).padStart(5, '0')}`;
    ids.push(id);
    if (rnd() < bannedShare) banned.add(id);
    rows.push(`('${id}','${tag} nick ${i}',${created},0,0,${banned.has(id) ? 1 : 0})`);
  }
  const statements = [`update players set banned = 1 where id = '${ids[6]}'`];
  for (let i = 0; i < rows.length; i += 80) {
    statements.push(`insert into players (id, nickname, created_at, streak, best_streak, banned) values ${rows.slice(i, i + 80).join(',')}`);
  }

  const edges = new Set();
  for (let i = 0; i < P; i++) {
    for (let k = 0; k < 3; k++) {
      const j = Math.floor(rnd() * P);
      if (j !== i) { edges.add(`${i}:${j}`); edges.add(`${j}:${i}`); }
    }
  }
  const edgeRows = [...edges].map((e) => { const [a, b] = e.split(':'); return `('${ids[+a]}','${ids[+b]}','code',${created})`; });
  for (let i = 0; i < edgeRows.length; i += 80) {
    statements.push(`insert into friends (player_id, friend_id, source, created_at) values ${edgeRows.slice(i, i + 80).join(',')}`);
  }

  const submittedAt = new Map(); // nickname -> submitted_at on `date` (the response does not carry it)
  const dates = [date];
  for (let d = 1; d <= otherDays; d++) dates.push(new Date(Date.parse(date) - d * 86_400_000).toISOString().slice(0, 10));
  for (const day of dates) {
    // The viewers race (all but viewers[5]); the rest of the field is drawn at random.
    const others = ids.slice(7).map((id) => [rnd(), id]).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, R - 6);
    const racers = [...ids.slice(0, 5), ids[6], ...others];
    const resultRows = racers.map((id) => {
      let elapsed = Math.max(15_500, Math.round(Math.exp(Math.log(90_000) + 0.6 * normal())));
      if (ties) elapsed = Math.max(20_000, Math.round(elapsed / 5000) * 5000);
      const hints = pick([0.7, 0.9, 0.97]);
      const mistakes = pick([0.5, 0.75, 0.87, 0.95]);
      let flagged = elapsed < 17_000 || rnd() < 0.02 ? 1 : 0;
      if (ids.indexOf(id) < 4 || id === ids[6]) flagged = 0;
      if (id === ids[4]) flagged = 1;
      const at = ties ? created + Math.floor(rnd() * 3) * 1000 : created + Math.floor(rnd() * 86_400_000);
      if (day === date) submittedAt.set(id, at);
      return `('${id}','${day}',${elapsed},${hints},${mistakes},${at},${flagged})`;
    });
    for (let i = 0; i < resultRows.length; i += 80) {
      statements.push(`insert into daily_results (player_id, date, elapsed_ms, hints, mistakes, submitted_at, flagged) values ${resultRows.slice(i, i + 80).join(',')}`);
    }
  }
  await runAll(env, statements);
  viewers[6].banned = true;
  return { viewers, ids, banned, date };
}

/** GET /daily/leaderboard request. */
export function boardRequest(date, { scope = 'global', viewer = null, limit = null } = {}) {
  const query = `date=${date}${scope === 'friends' ? '&scope=friends' : ''}${limit == null ? '' : `&limit=${limit}`}`;
  return new Request(`${BASE}/daily/leaderboard?${query}`, viewer ? { headers: authOf(viewer) } : {});
}

/**
 * The leaderboard response body as the Worker built it before migration 0010: the old queries (`legacy` in
 * board.js) put together the way the old route did. The new route must give the same text.
 */
export async function legacyBoardBody(env, date, { scope = 'global', viewer = null, limit = 50 } = {}) {
  const boardOf = scope === 'friends' ? viewer.playerId : null;
  // Names follow the stranger rule: a typed name only for the viewer and their friends (nickname.js publicNickname).
  const known = await friendIdsOf(env, viewer && viewer.playerId);
  const entries = (await legacy.top(env, date, boardOf, limit)).map((row, index) => ({
    rank: index + 1,
    nickname: known.has(row.playerId) ? row.nickname : publicNickname(row.playerId, row.nickname),
    elapsedMs: row.elapsedMs,
    penaltyMs: penaltyMs(row.hints, row.mistakes),
    adjustedMs: adjustedMs(row.elapsedMs, row.hints, row.mistakes),
    hints: row.hints,
    mistakes: row.mistakes,
  }));
  const total = await legacy.total(env, date, boardOf);
  let me = null;
  if (viewer && !viewer.banned) {
    const mine = await env.DB.prepare(
      'select elapsed_ms, hints, mistakes, submitted_at, flagged from daily_results where player_id = ? and date = ?'
    ).bind(viewer.playerId, date).first();
    if (mine && mine.flagged === 0) {
      const place = await legacy.rank(env, date, mine, boardOf);
      me = {
        rank: place.rank,
        elapsedMs: mine.elapsed_ms,
        penaltyMs: penaltyMs(mine.hints, mine.mistakes),
        adjustedMs: adjustedMs(mine.elapsed_ms, mine.hints, mine.mistakes),
      };
    }
  }
  return JSON.stringify({ date, scope, total, entries, me });
}

/** The Friends screen's "raced today" ids with the query the Worker used before the read-cost change. */
export async function legacyPlayedToday(env, playerId, date) {
  const { results } = await env.DB.prepare(
    `select r.player_id as id, count(*) as c
     from daily_results r
     join friends f on f.friend_id = r.player_id
     where f.player_id = ? and r.date = ? and r.flagged = 0
     group by r.player_id`
  ).bind(playerId, date).all();
  return results.map((row) => row.id).sort();
}

/** Everything migration 0010 creates, in an order that can be dropped. */
export const MIGRATION_0010_DROPS = [
  'drop trigger if exists daily_results_board_ai',
  'drop trigger if exists daily_results_board_ad',
  'drop trigger if exists daily_results_board_au_old',
  'drop trigger if exists daily_results_board_au_new',
  'drop table if exists daily_board_totals',
  'drop table if exists daily_board_buckets',
  'drop index if exists idx_daily_results_board_adj',
  'drop index if exists idx_players_banned',
];
