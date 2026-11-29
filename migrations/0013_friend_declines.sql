-- Remembered declines: a declined friend request is not written again for DECLINE_MEMORY_MS
-- (src/worker/friends.js), neither by add by code nor by a platform sync (src/worker/platforms.js).
--
-- One row per (asker, player who declined), with the time of the latest decline. A row older than
-- the window is ignored and overwritten by the next decline. Additive only: no existing table or
-- row changes. Both ends cascade, so "Delete my data" removes a player's rows.
CREATE TABLE friend_declines (
  from_id     TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,  -- the asker
  to_id       TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,  -- the player who declined
  declined_at INTEGER NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
