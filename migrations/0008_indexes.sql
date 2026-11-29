-- Indexes for lookups and cascades that would otherwise scan whole tables.
--   devices(player_id):      every "devices of this player" query, and the players -> devices cascade on delete and merge.
--   h2h_matches(winner):     the anonymise-on-delete and merge updates (only p1 and p2 were indexed).
--   h2h_invites(from_id):    the merge update and the players cascade (only to_id was indexed).
-- No data changes. Safe to apply at any time.
CREATE INDEX IF NOT EXISTS idx_devices_player ON devices(player_id);
CREATE INDEX IF NOT EXISTS idx_h2h_matches_winner ON h2h_matches(winner);
CREATE INDEX IF NOT EXISTS idx_h2h_invites_from ON h2h_invites(from_id);
