-- Index for the per-hour win cap (src/worker/room-limits.js, mayRecordWin): "wins of this player in the last hour"
-- reads h2h_matches by winner and ended_at. With only idx_h2h_matches_winner, every finished match counts all of the
-- winner's rows; with the pair the count reads only the last hour's.
-- No data changes. Safe to apply at any time, before or after the Worker that uses it (the query works without it).
CREATE INDEX IF NOT EXISTS idx_h2h_matches_winner_ended ON h2h_matches(winner, ended_at);
