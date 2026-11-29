// The Friends Live part of tools/budget/measure.mjs: what a live socket costs to open, keep and close, what a
// player who chose to be seen adds, the three ways a friend challenge ends, and a mass reconnect.
import { sleep } from './lib.mjs';
import { crowdPlayer, loneVisiblePlayer, visibleFriends, visiblePlayer } from './seed-live.mjs';
import * as live from './sessions-live.mjs';
import { openFriends } from './sessions.mjs';
import { runStorm } from './storm.mjs';

/**
 * The measuring server's lease settings. The hub ignores a `renew` that comes sooner than half of LIVE_RENEW_S after
 * the socket opened, so the renewal is measured with a 10-second setting and a 6-second wait. The setting changes
 * only the time written into the lease, not what a connection, a renewal or a close reads and writes.
 */
export const LIVE_VARS = { LIVE_LEASE_S: 120, LIVE_RENEW_S: 10 };
const RENEW_WAIT_MS = 6000;
/** How many of the visible player's friends hold a live socket in each measurement. */
export const FRIEND_COUNTS = [0, 1, 5, 20];

/** One hidden player (the default): connect, ping, renew, a second socket, and the two kinds of close. */
async function socketLife(measure, player) {
  const first = await measure('live_connect_first', 'Live socket, the first connection a player ever makes (hidden): ticket, upgrade, hello, lease', () => live.liveConnect(player));
  await live.liveClose(first);
  const socket = await measure('live_connect', 'Live socket connects (hidden player): ticket, upgrade, hello, lease', () => live.liveConnect(player));
  await measure('live_ping', 'Live socket keep-alive ping (answered by the runtime)', () => live.livePing(socket));
  await sleep(RENEW_WAIT_MS);
  await measure('live_renew', 'Live socket renew: device check and lease', () => live.liveRenew(socket));
  const second = await measure('live_connect_second', 'A second socket of the same player connects (another device, or a reconnect that overlaps)', () => live.liveConnect(player));
  await measure('live_close_other_open', 'A live socket closes while another of the player is open', () => live.liveClose(second));
  await measure('live_close', 'The last live socket of a player closes (hidden)', () => live.liveClose(socket));
}

/** Connects and closes once, unmeasured: the very first connection of a player writes one row more (its presence row). */
async function warm(player) {
  await live.liveClose(await live.liveConnect(player));
}

/** One player connects and its last socket closes, both measured. `told`: the friends' sockets that must hear of it. */
async function comeAndGo(measure, player, ids, labels, told, extra) {
  const socket = await measure(ids[0], labels[0], async () => {
    const opened = await live.liveConnect(player);
    if (told.length) await live.friendFrames(told, player.playerId, 'online');
    return opened;
  }, extra);
  if (extra.friendsConnected === FRIEND_COUNTS.at(-1)) await measure('live_friends_open_20', 'Open Friends (list and challenges), 20 friends, all connected and hidden', () => openFriends(player));
  await measure(ids[1], labels[1], async () => {
    await live.liveClose(socket);
    if (told.length) await live.friendFrames(told, player.playerId, null);
  }, extra);
}

/**
 * What a long friends list costs and what being seen adds. A hidden player with 20 friends; a visible player with
 * one friend (0 and 1 of them connected); a visible player with 20 friends while 0, 1, 5 and 20 of them hold a socket.
 */
async function visibleLife(measure) {
  const [seen, crowd, lone, friends] = [visiblePlayer(), crowdPlayer(), loneVisiblePlayer(), visibleFriends()];
  for (const player of [seen, crowd, lone]) await warm(player);
  await openFriends(seen); // the first open of Friends makes the friend code; that is the "one friend" row's business
  await comeAndGo(measure, crowd, ['live_connect_20f', 'live_close_20f'], ['Live socket connects (hidden player with 20 friends)', 'The last live socket closes (hidden player with 20 friends)'], [], { friends: 20 });
  const open = [];
  for (const n of FRIEND_COUNTS) {
    while (open.length < n) open.push(await live.liveConnect(friends[open.length]));
    if (n <= 1) await comeAndGo(measure, lone, [`live_lone_visible_connect_${n}`, `live_lone_visible_close_${n}`], ['A visible player with 1 friend connects', "A visible player's last socket closes (1 friend)"], open.slice(0, n), { friends: 1, friendsConnected: n, lone: true });
    await comeAndGo(measure, seen, [`live_visible_connect_${n}`, `live_visible_close_${n}`], ['A visible player with 20 friends connects', "A visible player's last socket closes (20 friends)"], open, { friends: 20, friendsConnected: n });
  }
  open.forEach((socket) => socket.close());
  await sleep(1500);
}

/** The three ways a friend challenge ends, both players with their live sockets open. */
async function challenges(measure, a, b, friendId) {
  const liveA = await live.liveConnect(a);
  const liveB = await live.liveConnect(b);
  await measure('live_challenge_decline', 'Friend challenge, declined: sent, pop-up shown, "Not now", the challenger then cancels', () => live.challengeDeclined(a, b, friendId, liveB));
  await measure('live_challenge_cancel', 'Friend challenge, canceled: sent, pop-up shown, the challenger cancels', () => live.challengeCanceled(a, b, friendId, liveB));
  await measure('live_challenge_win', 'Friend challenge to a win: sent, shown, accepted, the room starts by itself, 6x6, 60 marks each (both players)', () => live.challengeToWin(a, b, friendId, liveA, liveB));
  const ended = Date.now();
  liveA.close();
  liveB.close();
  await sleep(1500);
  return ended;
}

/** Everything Friends Live. Answers when its match ended (its room cleans itself up five minutes later) and the storm's outcome. */
export async function liveActions(measure, a, b, friendId) {
  await socketLife(measure, a);
  await visibleLife(measure);
  const matchEnded = await challenges(measure, a, b, friendId);
  const storm = await runStorm(measure);
  return { matchEnded, storm };
}
