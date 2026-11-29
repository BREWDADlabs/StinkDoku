CREATE TABLE devices (
  id            TEXT PRIMARY KEY,           -- uuid v4
  key_hash      TEXT NOT NULL,              -- hex sha256 of deviceKey
  nickname      TEXT NOT NULL,
  created_at    INTEGER NOT NULL,           -- unix ms
  last_seen_at  INTEGER NOT NULL,
  streak        INTEGER NOT NULL DEFAULT 0, -- current daily-race streak
  best_streak   INTEGER NOT NULL DEFAULT 0,
  last_daily    TEXT,                       -- 'YYYY-MM-DD' of last accepted submit
  banned        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE daily_puzzles (                -- cache so the Worker generates each day once
  date        TEXT PRIMARY KEY,             -- 'YYYY-MM-DD' (UTC)
  n           INTEGER NOT NULL,
  regions     TEXT NOT NULL,                -- JSON int array, length n*n
  solution    TEXT NOT NULL,                -- JSON int array, length n (never sent to clients)
  engine_ver  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE daily_starts (
  device_id   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  started_at  INTEGER NOT NULL,             -- server unix ms; first start wins (idempotent)
  PRIMARY KEY (device_id, date)
);

CREATE TABLE daily_results (
  device_id    TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  date         TEXT NOT NULL,
  elapsed_ms   INTEGER NOT NULL,            -- server-computed: submitted_at - started_at
  client_ms    INTEGER,                     -- what the client timer said (diagnostics only)
  hints        INTEGER NOT NULL DEFAULT 0,
  mistakes     INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER NOT NULL,
  flagged      INTEGER NOT NULL DEFAULT 0,  -- suspicious but accepted; hidden from board
  PRIMARY KEY (device_id, date)
);
CREATE INDEX idx_daily_results_board ON daily_results(date, flagged, elapsed_ms);
