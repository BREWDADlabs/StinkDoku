-- Friend codes, friendships, optional platform identity, friend challenges.
-- Nothing here is required to play: friends are an optional layer on
-- top of the anonymous device identity from 0001_init.sql.

-- Short shareable friend code. Assigned lazily by the Worker (existing devices get
-- one the first time they touch /friends), so this migration needs no backfill.
-- SQLite allows many NULLs inside a UNIQUE index.
ALTER TABLE devices ADD COLUMN friend_code TEXT;
CREATE UNIQUE INDEX idx_devices_friend_code ON devices(friend_code);

-- Mutual friend edges. Adding by code writes both directions; removing deletes both.
-- `source` records how the edge was made: 'code' or 'platform'.
CREATE TABLE friends (
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  friend_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  source     TEXT NOT NULL DEFAULT 'code',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, friend_id)
);
CREATE INDEX idx_friends_friend ON friends(friend_id);

-- Optional Game Center / Play Games identity. Only a platform-salted hash of the
-- player id is stored; the raw id never reaches the server.
CREATE TABLE device_platforms (
  device_id        TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  platform         TEXT NOT NULL,            -- 'ios' | 'android'
  platform_id_hash TEXT NOT NULL,            -- sha256('<platform>:<raw player id>')
  display_name     TEXT,
  updated_at       INTEGER NOT NULL,
  PRIMARY KEY (device_id, platform)
);
CREATE INDEX idx_device_platforms_hash ON device_platforms(platform_id_hash);

-- Pending "challenge a friend" invites. Joining reuses the existing room WebSocket,
-- so an invite is only a pointer at a room code.
CREATE TABLE h2h_invites (
  room_code   TEXT PRIMARY KEY,
  from_id     TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  to_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  n           INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX idx_h2h_invites_to ON h2h_invites(to_id, expires_at);
