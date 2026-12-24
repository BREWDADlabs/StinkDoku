// Compare-and-set on a player's stored progress, for every writer of it (PUT, reset, link merge).
//
// A writer reads the row, builds a new copy, and writes it back only if the row is still the one it read: the row's
// `progress_updated_at` and the length of `progress` (counted by SQLite itself) name the copy. Every writer moves
// `progress_updated_at` strictly forward (`nextStamp`), so a different copy cannot look the same.

// A copy's name as the writers compare it. `row` comes from a select that also has `length(progress) as plen`.
export const copyName = (row) => `${(row && row.progress_updated_at) || 0}:${(row && row.plen) || 0}`;

export const nextStamp = (now, ...stamps) => Math.max(now, ...stamps.map((stamp) => (stamp || 0) + 1));

export const SQL_COPY_NAME = "coalesce(progress_updated_at, 0) || ':' || coalesce(length(progress), 0)";

// A statement for a D1 batch that fails (integer overflow, which rolls the whole batch back) unless the player's row is still
// the copy that was read. Put it first in the batch and catch `isStaleCopy`.
export function copyGuard(env, playerId, row) {
  return env.DB.prepare(`select abs(-9223372036854775807 - 1) where (select ${SQL_COPY_NAME} from players where id = ?) is not ?`)
    .bind(playerId, copyName(row));
}

export const isStaleCopy = (error) => /integer overflow/i.test(String((error && error.message) || error));

// The copy a writer starts from.
export function readCopy(env, playerId) {
  return env.DB.prepare('select progress, progress_updated_at, length(progress) as plen from players where id = ?').bind(playerId).first();
}

// Writes `text` only if the row is still the copy `row`. Answers whether it was written.
export async function writeCopy(env, playerId, row, text, at) {
  const done = await env.DB.prepare(
    `update players set progress = ?, progress_updated_at = ? where id = ? and ${SQL_COPY_NAME} = ?`
  ).bind(text, at, playerId, copyName(row)).run();
  return Boolean(done.meta && done.meta.changes === 1);
}
