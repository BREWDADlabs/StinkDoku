#!/usr/bin/env node
// A hundred live sockets reconnecting at the same moment, end to end: real WebSockets through the Worker's
// ticket and socket routes to a hundred PlayerHub objects of a local `wrangler dev`, with the presence leases read
// straight from the local database afterwards. It fails (throws; exit code 1 when run by itself) unless
//   - every reconnect is served (a `hello`) or refused cleanly (an answer or a close, never a hang),
//   - every player who holds a socket has a live lease, and every player without one has lease 0,
//   - a reconnect that overlaps the old socket never leaves a lease at 0,
//   - the ticket route gives one device six tickets a minute and refuses the rest with 429.
//
//   node tools/budget/storm.mjs      by itself: its own server (port 8792, state .wrangler/budget), about a minute
// tools/budget/measure.mjs runs the same steps and records what the storm costs.
import { fileURLToPath } from 'node:url';
import { freshState, localSql, sleep, sqlRows, startServer, stopServer } from './lib.mjs';
import { limitPlayer, seedSql, stormPlayers } from './seed-live.mjs';
import { askTicket, liveConnect } from './sessions-live.mjs';

const TICKETS_A_MINUTE = 6; // RL_LIVE in wrangler.toml

function check(ok, message) {
  if (!ok) throw new Error(`storm: ${message}`);
}

/** lease_until of every storm player, by player id (a player who never connected has no row). */
function leases() {
  const rows = sqlRows("select player_id, lease_until from presence where player_id like '5eed0001-%'");
  return new Map(rows.map((row) => [row.player_id, row.lease_until]));
}

/** Every player with a socket holds a lease that has not run out; every other player's lease is 0. */
function checkLeases(players, sockets, when) {
  const now = Date.now();
  const stored = leases();
  const wrong = players.filter((player, i) => {
    const lease = stored.get(player.playerId);
    return sockets[i] ? !(lease > now) : lease !== 0;
  });
  check(wrong.length === 0, `${when}: ${wrong.length} of ${players.length} leases are wrong (first: ${wrong[0]?.playerId} = ${stored.get(wrong[0]?.playerId)})`);
}

/** One attempt per player, all at the same moment. A refusal counts; anything else that fails is an error. */
async function connectAll(players) {
  const tries = await Promise.allSettled(players.map((player) => liveConnect(player)));
  const sockets = tries.map((t) => (t.status === 'fulfilled' ? t.value : null));
  const refused = tries.filter((t) => t.status === 'rejected').map((t) => t.reason);
  for (const error of refused) check(typeof error.refused === 'string', `an attempt failed without a clean answer: ${error.message}`);
  return { sockets, served: sockets.filter(Boolean).length, refused: refused.map((e) => e.refused) };
}

/** Every socket drops (a deploy), and every client connects again at once. */
export async function reconnectAll(players, sockets) {
  sockets.forEach((live) => live?.close());
  return connectAll(players);
}

/** Every client opens its new socket first and only then lets the old one go. */
export async function overlapAll(players, sockets) {
  const next = await connectAll(players);
  sockets.forEach((live) => live?.close());
  return next;
}

/** One device asks for more tickets than a minute allows. */
export async function ticketLimit(player, asks = TICKETS_A_MINUTE + 4) {
  const answers = [];
  for (let i = 0; i < asks; i += 1) answers.push((await askTicket(player)).status);
  const given = answers.filter((status) => status === 200).length;
  check(answers.every((status) => status === 200 || status === 429), `the ticket route answered ${answers.join(', ')}`);
  check(given === TICKETS_A_MINUTE, `${given} tickets were given in a minute, the limit is ${TICKETS_A_MINUTE} (answers: ${answers.join(', ')})`);
  check(answers.slice(TICKETS_A_MINUTE).every((status) => status === 429), 'a ticket was given after the limit was reached');
  return { asks, given, refused: asks - given };
}

/**
 * The whole storm. `measured(id, label, run)` wraps the two reconnects so measure.mjs can record their cost; by
 * default they just run. Answers what happened, for the report.
 */
export async function runStorm(measured = (id, label, run) => run()) {
  const players = stormPlayers();
  let now = await connectAll(players);
  check(now.served === players.length, `only ${now.served} of ${players.length} first connections were served (${now.refused.join(', ')})`);
  await sleep(1500);
  checkLeases(players, now.sockets, 'after the first connect');

  const dropped = await measured('live_storm_100', `Mass reconnect: ${players.length} sockets drop and ${players.length} players connect again at once`, () => reconnectAll(players, now.sockets));
  check(dropped.served + dropped.refused.length === players.length, 'an attempt neither connected nor was refused');
  await sleep(1500);
  checkLeases(players, dropped.sockets, 'after the reconnect');

  const overlapped = await measured('live_storm_overlap_100', `Mass reconnect, new socket before the old one closes (${players.length} players)`, () => overlapAll(players, dropped.sockets));
  await sleep(1500);
  checkLeases(players, overlapped.sockets.map((live, i) => live || dropped.sockets[i]), 'after the overlapping reconnect');

  const limit = await ticketLimit(limitPlayer());
  overlapped.sockets.forEach((live) => live?.close());
  await sleep(2500);
  checkLeases(players, players.map(() => null), 'after every socket closed');
  return { players: players.length, reconnect: { served: dropped.served, refused: dropped.refused }, overlap: { served: overlapped.served, refused: overlapped.refused }, ticketLimit: limit };
}

async function main() {
  freshState();
  localSql(seedSql());
  await startServer();
  try {
    console.log(JSON.stringify(await runStorm(), null, 2));
    console.log('storm: every check passed');
  } finally {
    await stopServer();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
