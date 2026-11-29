-- Leaderboard reads (docs/LEADERBOARD_READS.md). Additive only: one index on daily_results, one on players,
-- two small counter tables and the triggers that keep them. Nothing existing is changed or dropped, so the current
-- Worker and old clients keep working with or without this migration, before and after it.
--
-- 1) One index that matches the leaderboard's ORDER BY (the ranked time) and holds every column the top-50, the rank
--    and the count read, so none of them touches the table.
--    The expression must stay the same as ADJUSTED_SQL in src/shared/scoring.js (10000 per hint, 5000 per mistake),
--    or SQLite stops using the index. test/worker/leaderboard-reads.test.js fails if they drift apart.
CREATE INDEX IF NOT EXISTS idx_daily_results_board_adj
  ON daily_results (date, flagged, (elapsed_ms + hints * 10000 + mistakes * 5000), elapsed_ms, mistakes, hints, submitted_at, player_id);

-- 2) Lets "leave out banned players" read only the banned players instead of joining players for every result.
CREATE INDEX IF NOT EXISTS idx_players_banned ON players (id) WHERE banned = 1;

-- 3) Per-day counters, kept by triggers so every code path (race submit, device-link merge, the Delete my data
--    cascade, the old and the new Worker) keeps them right.
--      daily_board_totals:  unflagged results per day.
--      daily_board_buckets: unflagged results per 3-second band of ranked time (3000 = BOARD_BUCKET_MS in
--                           src/worker/board.js), used to rank a player without scanning the day.
--    Banned players are NOT taken out here (a ban does not touch daily_results); the queries subtract them.
CREATE TABLE IF NOT EXISTS daily_board_totals (date TEXT PRIMARY KEY, total INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS daily_board_buckets (date TEXT NOT NULL, bucket INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (date, bucket)) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS daily_results_board_ai AFTER INSERT ON daily_results WHEN NEW.flagged = 0
BEGIN
  INSERT INTO daily_board_totals (date, total) VALUES (NEW.date, 1) ON CONFLICT (date) DO UPDATE SET total = total + 1;
  INSERT INTO daily_board_buckets (date, bucket, n) VALUES (NEW.date, (NEW.elapsed_ms + NEW.hints * 10000 + NEW.mistakes * 5000) / 3000, 1) ON CONFLICT (date, bucket) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS daily_results_board_ad AFTER DELETE ON daily_results WHEN OLD.flagged = 0
BEGIN
  UPDATE daily_board_totals SET total = total - 1 WHERE date = OLD.date;
  UPDATE daily_board_buckets SET n = n - 1 WHERE date = OLD.date AND bucket = (OLD.elapsed_ms + OLD.hints * 10000 + OLD.mistakes * 5000) / 3000;
END;

-- An update is counted as "old row out, new row in". Only the columns the counters depend on fire it.
CREATE TRIGGER IF NOT EXISTS daily_results_board_au_old AFTER UPDATE OF date, elapsed_ms, hints, mistakes, flagged ON daily_results WHEN OLD.flagged = 0
BEGIN
  UPDATE daily_board_totals SET total = total - 1 WHERE date = OLD.date;
  UPDATE daily_board_buckets SET n = n - 1 WHERE date = OLD.date AND bucket = (OLD.elapsed_ms + OLD.hints * 10000 + OLD.mistakes * 5000) / 3000;
END;

CREATE TRIGGER IF NOT EXISTS daily_results_board_au_new AFTER UPDATE OF date, elapsed_ms, hints, mistakes, flagged ON daily_results WHEN NEW.flagged = 0
BEGIN
  INSERT INTO daily_board_totals (date, total) VALUES (NEW.date, 1) ON CONFLICT (date) DO UPDATE SET total = total + 1;
  INSERT INTO daily_board_buckets (date, bucket, n) VALUES (NEW.date, (NEW.elapsed_ms + NEW.hints * 10000 + NEW.mistakes * 5000) / 3000, 1) ON CONFLICT (date, bucket) DO UPDATE SET n = n + 1;
END;

-- 4) Backfill, one statement each (computed from the table at that instant, so correct whatever the triggers did first).
INSERT OR REPLACE INTO daily_board_totals (date, total)
  SELECT date, count(*) FROM daily_results WHERE flagged = 0 GROUP BY date;
INSERT OR REPLACE INTO daily_board_buckets (date, bucket, n)
  SELECT date, (elapsed_ms + hints * 10000 + mistakes * 5000) / 3000, count(*) FROM daily_results WHERE flagged = 0 GROUP BY 1, 2;

-- Later, in a separate migration once the new Worker is live everywhere (saves one written row per race):
--   DROP INDEX IF EXISTS idx_daily_results_board;
