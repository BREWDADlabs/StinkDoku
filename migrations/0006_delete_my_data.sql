-- Tracks each player's active head-to-head room so "Delete my data"
-- can end it server-side. The Durable Object is keyed by room code, so without
-- this index the Worker has no way to find the rooms a player is in.
--
-- One row per (player, room); a player can be in more than one room only via two
-- linked devices. `player_id` cascades, so deleting the player removes its rows.
CREATE TABLE active_rooms (
  player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  room_code  TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, room_code)
);
CREATE INDEX idx_active_rooms_room ON active_rooms(room_code);
