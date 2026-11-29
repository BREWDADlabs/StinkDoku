-- Verified Game Center identity (cross-device auto-sync).
--
-- One row per verified platform identity. `id_hash` is a one-way hash the Worker derives
-- itself from Apple's signed team player id (the raw id is checked and then discarded, never
-- stored). The primary key makes a Game Center account belong to exactly one StinkDoku
-- player, and the unique index lets a player hold at most one account per platform, so two
-- different Game Center accounts can never be chained into one player.
--
-- `player_id` cascades: "Delete my data" removes the row with the player.
CREATE TABLE platform_identities (
  platform   TEXT NOT NULL,                       -- 'ios'
  id_hash    TEXT NOT NULL,                       -- sha256 hex, derived server-side from the verified id
  player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (platform, id_hash)
);
CREATE UNIQUE INDEX idx_platform_identities_player ON platform_identities(player_id, platform);
