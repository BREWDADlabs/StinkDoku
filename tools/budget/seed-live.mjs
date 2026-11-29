// Players written straight into the local database for the Friends Live measurements. Registering through
// the API is limited to five a minute per address, and adding a friend to ten a minute per device, so the hundred
// players of the reconnect storm and the twenty friends of the visible player are seeded instead, exactly as the
// leaderboard rows are (measure.mjs). Their rows are what POST /device and POST /friends would have written.
import { createHash } from 'node:crypto';

export const STORM_PLAYERS = 100;
export const VISIBLE_FRIENDS = 20;

const tail = (i) => i.toString(16).padStart(12, '0');

/** Seeded player `i` of a group: ids shaped like the real ones (a live ticket only takes UUIDs), and a known key. */
export function seeded(group, i) {
  return {
    playerId: `5eed000${group}-0000-4000-8000-${tail(i)}`,
    deviceId: `5eed00a${group}-0000-4000-8000-${tail(i)}`,
    deviceKey: `budget-seed-key-${group}-${i}`,
    nickname: `Seed${group} ${i}`,
  };
}

/** Group 1: the storm's players (hidden, the default), and one more device for the ticket limit check. */
export const stormPlayers = () => Array.from({ length: STORM_PLAYERS }, (_, i) => seeded(1, i));
export const limitPlayer = () => seeded(1, STORM_PLAYERS);
/** Group 2: one player who chose to be seen, and that player's friends (hidden). */
export const visiblePlayer = () => seeded(2, 0);
export const visibleFriends = () => Array.from({ length: VISIBLE_FRIENDS }, (_, i) => seeded(2, i + 1));
/** Group 3: a hidden player with the same twenty friends, so the cost of a long friends list can be told apart from the cost of being seen. */
export const crowdPlayer = () => seeded(3, 0);
/** Group 4: a player who chose to be seen and has one friend (the first of the twenty). */
export const loneVisiblePlayer = () => seeded(4, 0);

const quote = (text) => `'${String(text).replace(/'/g, "''")}'`;

function playerSql(player, now, showOnline) {
  const hash = createHash('sha256').update(player.deviceKey).digest('hex');
  return [
    `insert into players (id, nickname, created_at, streak, best_streak, banned, show_online) values (${quote(player.playerId)}, ${quote(player.nickname)}, ${now}, 0, 0, 0, ${showOnline ? 1 : 0});`,
    `insert into devices (id, key_hash, player_id, platform, created_at, last_seen_at) values (${quote(player.deviceId)}, ${quote(hash)}, ${quote(player.playerId)}, 'web', ${now}, ${now});`,
  ];
}

/** The SQL for every seeded player. Run it with the dev server stopped (lib.mjs localSql). */
export function seedSql(now = Date.now()) {
  const lines = [];
  for (const player of [...stormPlayers(), limitPlayer(), ...visibleFriends()]) lines.push(...playerSql(player, now, false));
  const befriend = (one, other) => {
    lines.push(`insert into friends (player_id, friend_id, source, created_at) values (${quote(one.playerId)}, ${quote(other.playerId)}, 'code', ${now});`);
    lines.push(`insert into friends (player_id, friend_id, source, created_at) values (${quote(other.playerId)}, ${quote(one.playerId)}, 'code', ${now});`);
  };
  lines.push(...playerSql(visiblePlayer(), now, true), ...playerSql(crowdPlayer(), now, false), ...playerSql(loneVisiblePlayer(), now, true));
  for (const friend of visibleFriends()) {
    befriend(visiblePlayer(), friend);
    befriend(crowdPlayer(), friend);
  }
  befriend(loneVisiblePlayer(), visibleFriends()[0]);
  return lines.join('\n');
}
