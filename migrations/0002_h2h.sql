CREATE TABLE h2h_matches (
  id          TEXT PRIMARY KEY,             -- uuid
  room_code   TEXT NOT NULL,
  n           INTEGER NOT NULL,
  seed        INTEGER NOT NULL,
  p1          TEXT NOT NULL,                -- device ids
  p2          TEXT NOT NULL,
  winner      TEXT,                         -- device id or NULL (draw/abandoned)
  reason      TEXT NOT NULL,                -- solved|forfeit|out_of_hearts|timeout|disconnect|abandoned
  p1_ms       INTEGER, p2_ms INTEGER,
  started_at  INTEGER NOT NULL,
  ended_at    INTEGER NOT NULL
);
CREATE INDEX idx_h2h_p1 ON h2h_matches(p1);
CREATE INDEX idx_h2h_p2 ON h2h_matches(p2);
