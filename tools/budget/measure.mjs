#!/usr/bin/env node
// Measures what each player action costs on Cloudflare's Free meters, against a local `wrangler dev` started with
// BUDGET_TRACE=1 (src/worker/budget.js). It uses its own port and state folder, so it does not disturb a dev server
// or the Playwright servers. Nothing remote is touched.
//
//   node tools/budget/measure.mjs            runs everything (about fifteen minutes: a finished room is cleaned up
//                                            by its own alarm five minutes after the match, and that is measured)
//   node tools/budget/measure.mjs --quick    skips the five-minute wait (no "room cleanup" row)
//   node tools/budget/measure.mjs --live     only the Friends Live sessions, printed and not written (for trying them out)
//
// Writes tools/budget/unit-costs.json. tools/budget/report.mjs turns that file into the tables of
// docs/RESOURCE_BUDGET.md.
import { writeFileSync } from 'node:fs';
import { freshState, localSql, readCounters, sleep, startServer, stopServer } from './lib.mjs';
import { LIVE_VARS, liveActions } from './measure-live.mjs';
import { seedSql } from './seed-live.mjs';
import * as s from './sessions.mjs';

const QUICK = process.argv.includes('--quick');
const LIVE_ONLY = process.argv.includes('--live');
const OUT = 'tools/budget/unit-costs.json';
const CLEANUP_MS = 5 * 60_000; // must equal CLEANUP_MS in src/worker/room.js
const today = new Date().toISOString().slice(0, 10);
const rows = [];

// requireDevice writes devices.last_seen_at at most once a minute for a device. Whether a measured action happened
// to include that write depends only on timing, so it is taken out here and added back by the model as its own line.
const TOUCH_SQL = 'update devices set last_seen_at = ? where id = ?';

/** The meters of one counters reading, as plain numbers. */
function cost(c) {
  const o = c.objects;
  const touch = c.d1.sql[TOUCH_SQL] || { runs: 0, rowsRead: 0, rowsWritten: 0 };
  return {
    workerRequests: c.worker.requests,
    d1RowsRead: c.d1.rowsRead - touch.rowsRead,
    d1RowsWritten: c.d1.rowsWritten - touch.rowsWritten,
    lastSeenWrites: touch.runs,
    lastSeenRowsWritten: touch.rowsWritten,
    d1Statements: c.d1.statements,
    doFetch: o.fetch, doRpc: o.rpc, doAlarm: o.alarm, doSocketMessages: o.wsMessage, doSocketAccepts: o.wsAccept,
    // Billed as requests: fetches, RPC calls, alarms, and incoming socket messages at 20 to 1.
    doRequests: o.fetch + o.rpc + o.alarm + o.wsMessage / 20,
    doRowsWritten: o.storage.put + o.storage.delete + o.storage.setAlarm,
    doPut: o.storage.put, doDelete: o.storage.delete, doSetAlarm: o.storage.setAlarm, doDeleteAlarm: o.storage.deleteAlarm, doDeleteAll: o.storage.deleteAll,
    doRowsRead: o.storage.get + o.storage.list,
    doHandlerMs: o.handlerMs,
    doTimerHoldMs: o.timerHoldMs,
  };
}

async function measure(id, label, run, extra = {}) {
  await sleep(300);
  await readCounters(); // start from zero
  const info = await run();
  await sleep(500); // let closes and waitUntil work finish
  const counters = await readCounters();
  const row = { id, label, ...extra, cost: cost(counters), routes: counters.worker.routes, sql: counters.d1.sql, d1UnmeteredStatements: counters.d1.unmetered };
  if (info && typeof info === 'object' && !Array.isArray(info) && info.marks) row.match = info;
  rows.push(row);
  const k = row.cost;
  console.log(`${id.padEnd(26)} worker ${String(k.workerRequests).padStart(3)}  d1 r/w ${k.d1RowsRead}/${k.d1RowsWritten}  do req ${k.doRequests.toFixed(2)}  do rows w ${k.doRowsWritten}  handler ${k.doHandlerMs} ms`);
  return info;
}

/** Players who have already raced today, so the cost of the leaderboard queries can be read at several sizes. */
function seedRacers(from, to) {
  return `with recursive seq(i) as (select ${from} union all select i + 1 from seq where i < ${to})
insert into players (id, nickname, created_at, streak, best_streak, banned) select 'seed-' || i, 'Seed ' || i, 1, 0, 0, 0 from seq;
with recursive seq(i) as (select ${from} union all select i + 1 from seq where i < ${to})
insert into daily_results (player_id, date, elapsed_ms, client_ms, hints, mistakes, submitted_at, flagged)
select 'seed-' || i, '${today}', 60000 + i * 37, null, i % 3, i % 2, 1, 0 from seq;`;
}

/** The race and both leaderboards with `racers` results already in the table for today. */
async function raceAt(racers, racer, viewer) {
  await measure(`race_${racers}`, 'Daily Race: today, start, submit', () => s.race(racer), { racersBefore: racers });
  await measure(`board_global_${racers}`, 'Leaderboard, everyone (top 50)', () => s.leaderboard(viewer, 'global'), { racersBefore: racers + 1 });
  await measure(`board_friends_${racers}`, 'Leaderboard, friends', () => s.leaderboard(viewer, 'friends'), { racersBefore: racers + 1 });
  await measure(`friends_open_${racers}`, 'Open Friends (list and challenges)', () => s.openFriends(viewer), { racersBefore: racers + 1 });
}

/** Launches, wins, a name change and friending: the actions with no room. Answers the newcomer and A's friend id. */
async function everydayActions(a, b) {
  const newcomer = await measure('first_launch', 'First launch and first online use (web): picture list, name choices, register', () => s.firstLaunch());
  await measure('nickname_change', 'Change nickname (random name, save)', () => s.changeNickname(newcomer));
  await measure('returning_launch', 'Returning launch (web): picture list, progress sync', () => s.returningLaunch(a));
  await measure('level_win', 'Level win: progress sync, win picture (web)', () => s.win(a, 31));
  await measure('daily_practice_win', 'Daily practice win: progress sync, win picture (web)', () => s.win(a, 31));
  const listB = await s.openFriends(b);
  await measure('friend_add', 'Add a friend by code (sends a request)', () => s.addFriend(a, listB.friendCode));
  await measure('friend_accept', 'Accept a friend request', () => s.acceptFirstRequest(b));
  const listA = await measure('friends_open', 'Open Friends (list and challenges), one friend', () => s.openFriends(a));
  return { newcomer, friendId: listA.friends[0].id };
}

/** The room actions. Each unmeasured short match only brings its room to an end, so every room has a cleanup alarm. Answers when the last one ended. */
async function matches(a, b, friendId) {
  const challengeRoom = await measure('challenge', 'Friend challenge: send, friend opens Friends, friend joins (no match)', () => s.challenge(a, b, friendId));
  await s.shortMatch(challengeRoom, a, b);
  await measure('room_match', `Room-code match, 6x6, ${s.MARKS_PER_PLAYER} marks each, to a win (both players)`, () => s.roomMatch(a, b));
  const quickRoom = await measure('quick_pairing', 'Quick match: both queue and are paired (no match)', () => s.quickMatchPairing(a, b));
  await s.shortMatch(quickRoom, a, b);
  const lastEnd = Date.now();
  await measure('quick_queue_alarm', 'Quick match: the queue alarm 60 s after the first player queued', () => sleep(62_000));
  return lastEnd;
}

/** Only the alarms that are meant to be measured may have run: a stray one would be a cost counted in the wrong row. */
function checkRows() {
  const match = rows.find((row) => row.id === 'room_match');
  if (!match || match.cost.doFetch < 2 || match.cost.doSocketMessages < 2 * s.MARKS_PER_PLAYER) throw new Error('the Durable Object counters did not arrive: is the Worker running in one isolate?');
  const alarms = { room_match: 1, live_challenge_win: 1, quick_queue_alarm: 1, room_cleanup_x3: CLEANUP_ROOMS };
  for (const row of rows) {
    if (row.cost.doAlarm !== (alarms[row.id] || 0)) throw new Error(`"${row.id}" saw ${row.cost.doAlarm} alarms, expected ${alarms[row.id] || 0}`);
  }
}

// The rooms whose cleanup alarms fall in the wait: the room of the challenge joined from the Friends list, the
// room-code match, the quick match and the challenge played over the live socket. (The row id still says x3.)
const CLEANUP_ROOMS = 4;

async function main() {
  freshState();
  localSql(seedSql()); // the storm's players and the visible player's friends (seed-live.mjs)
  await startServer(LIVE_VARS);
  const a = await s.register();
  const b = await s.register();
  if (LIVE_ONLY) {
    const listB = await s.openFriends(b);
    await s.addFriend(a, listB.friendCode);
    await s.acceptFirstRequest(b);
    const out = await liveActions(measure, a, b, (await s.openFriends(a)).friends[0].id);
    console.log(JSON.stringify(out.storm));
    return stopServer();
  }
  const { newcomer, friendId } = await everydayActions(a, b);
  const live = await liveActions(measure, a, b, friendId);
  const lastEnd = Math.max(live.matchEnded, await matches(a, b, friendId));
  await raceAt(0, a, a);
  const leaver = await s.register();
  await s.syncProgress(leaver);
  await measure('delete_my_data', 'Delete my data', () => s.deleteMyData(leaver));
  if (!QUICK) {
    const wait = lastEnd + CLEANUP_MS + 5000 - Date.now();
    console.log(`waiting ${Math.round(wait / 1000)} s for the ${CLEANUP_ROOMS} rooms to clean themselves up`);
    await measure('room_cleanup_x3', 'Room cleanup five minutes after a match (four rooms)', () => sleep(Math.max(0, wait)), { rooms: CLEANUP_ROOMS });
  }
  for (const [racers, racer] of [[300, b], [1200, newcomer]]) {
    await stopServer();
    localSql(seedRacers(racers === 300 ? 1 : 301, racers));
    await startServer(LIVE_VARS);
    await raceAt(racers, racer, a);
  }
  await stopServer();
  if (!QUICK) checkRows();
  writeFileSync(OUT, `${JSON.stringify({ measuredOn: today, quick: QUICK, marksPerPlayer: s.MARKS_PER_PLAYER, pingsPerPlayer: s.PINGS_PER_PLAYER, liveVars: LIVE_VARS, storm: live.storm, rows }, null, 2)}\n`);
  console.log(`wrote ${OUT} (${rows.length} rows)`);
}

main().catch(async (error) => {
  console.error(error);
  await stopServer();
  process.exit(1);
});
