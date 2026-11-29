-- Cross-device "link a device" identity.
--
-- Before this migration a player IS a device: `devices` carries the nickname,
-- streak, friend code and ban flag, and friends / daily results / head-to-head rows
-- are keyed by `device_id`. That cannot express "one player, several devices".
--
-- This migration introduces a `players` row as the shared identity and re-keys the
-- social + competitive tables to `player_id`; `devices` becomes an authenticatable
-- handle (id + hashed key) that points at a player. Existing data is preserved 1:1:
-- every current device becomes its own player with the SAME id, so nothing is
-- orphaned, duplicated or renumbered.
--
-- ROLLBACK NOTE (D1 has no down-migrations; this file is forward-only).
--   To undo it on a database that holds data, apply this reverse DDL by hand
--   (order matters):
--     1. Re-add the moved devices columns and copy them back from players (one player
--        per device after the backfill below, so the copy is lossless):
--          ALTER TABLE devices ADD COLUMN nickname TEXT NOT NULL DEFAULT '';
--          ... likewise streak, best_streak, last_daily, banned, friend_code;
--          UPDATE devices SET nickname = (SELECT nickname FROM players WHERE players.id = devices.player_id), ...;
--     2. DROP TABLE link_codes;
--     3. Recreate friends / daily_starts / daily_results / h2h_invites exactly as in
--        0001_init.sql + 0003_friends.sql, keyed by device_id again (copying each
--        player_id back to its device id).
--     4. DROP INDEX idx_players_friend_code; DROP TABLE players;
--     5. ALTER TABLE devices DROP COLUMN player_id; ALTER TABLE devices DROP COLUMN platform;
--        CREATE UNIQUE INDEX idx_devices_friend_code ON devices(friend_code);
--   `h2h_matches` needs no DDL change (p1/p2/winner are opaque TEXT): after a rollback its
--   rows still hold player ids, which code from before this migration reads as device ids.

-- ---- players: the shared identity across devices (no accounts, no personal data) ----
CREATE TABLE players (
  id                  TEXT PRIMARY KEY,           -- uuid v4
  nickname            TEXT NOT NULL,
  created_at          INTEGER NOT NULL,
  streak              INTEGER NOT NULL DEFAULT 0,
  best_streak         INTEGER NOT NULL DEFAULT 0,
  last_daily          TEXT,                       -- 'YYYY-MM-DD' of last accepted daily submit
  friend_code         TEXT,                       -- short shareable code (UNIQUE when set)
  banned              INTEGER NOT NULL DEFAULT 0,
  progress            TEXT,                       -- JSON campaign-progress blob (src/shared/progress.js)
  progress_updated_at INTEGER
);
CREATE UNIQUE INDEX idx_players_friend_code ON players(friend_code);

-- Backfill: one player per existing device, reusing the device id as the player id.
-- Existing devices therefore keep their exact identity (same id, nickname, streak,
-- friend code and ban flag).
INSERT INTO players (id, nickname, created_at, streak, best_streak, last_daily, friend_code, banned)
SELECT id, nickname, created_at, streak, best_streak, last_daily, friend_code, banned FROM devices;

-- ---- devices: authenticatable handles that point at a player ----
ALTER TABLE devices ADD COLUMN player_id TEXT REFERENCES players(id) ON DELETE CASCADE;
ALTER TABLE devices ADD COLUMN platform TEXT;      -- 'ios' | 'android' | 'web' (best effort)
UPDATE devices SET player_id = id;

-- The identity columns now live on `players`. Drop the unique index before its column.
DROP INDEX IF EXISTS idx_devices_friend_code;
ALTER TABLE devices DROP COLUMN nickname;
ALTER TABLE devices DROP COLUMN streak;
ALTER TABLE devices DROP COLUMN best_streak;
ALTER TABLE devices DROP COLUMN last_daily;
ALTER TABLE devices DROP COLUMN friend_code;
ALTER TABLE devices DROP COLUMN banned;

-- ---- one-time link codes ----
-- 8 chars from the room-code alphabet, single use, 10-minute TTL, rate-limited.
CREATE TABLE link_codes (
  code        TEXT PRIMARY KEY,
  player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_by  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX idx_link_codes_player ON link_codes(player_id, expires_at);

-- ---- re-key the social + competitive tables to players ----
-- These tables are recreated, not migrated: rows they held before this point are dropped.
DROP TABLE friends;
CREATE TABLE friends (
  player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  friend_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  source     TEXT NOT NULL DEFAULT 'code',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, friend_id)
);
CREATE INDEX idx_friends_friend ON friends(friend_id);

DROP TABLE daily_starts;
CREATE TABLE daily_starts (
  player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, date)
);

DROP TABLE daily_results;
CREATE TABLE daily_results (
  player_id    TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  date         TEXT NOT NULL,
  elapsed_ms   INTEGER NOT NULL,
  client_ms    INTEGER,
  hints        INTEGER NOT NULL DEFAULT 0,
  mistakes     INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER NOT NULL,
  flagged      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, date)
);
CREATE INDEX idx_daily_results_board ON daily_results(date, flagged, elapsed_ms);

DROP TABLE h2h_invites;
CREATE TABLE h2h_invites (
  room_code   TEXT PRIMARY KEY,
  from_id     TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  to_id       TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  n           INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX idx_h2h_invites_to ON h2h_invites(to_id, expires_at);
