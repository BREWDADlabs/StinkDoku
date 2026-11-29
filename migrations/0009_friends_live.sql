-- Friends Live (docs/FRIENDS_PROTOCOL.md section 2): privacy switches, the presence lease,
-- and the invitation state machine. Forward only, no data is removed.

-- ---- privacy switches (owned by the player, read through src/worker/visibility.js) ----
-- show_online: hidden by default. A player is only shown as online or in a match to friends after
--   turning this on.
-- allow_challenges: on by default, so friend challenges keep working for everybody as before.
ALTER TABLE players ADD COLUMN show_online INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN allow_challenges INTEGER NOT NULL DEFAULT 1;

-- ---- presence: a self-expiring copy of "has a live socket" for list queries ----
-- Written for every connected player, hidden ones too; visibility.js decides who may read it.
CREATE TABLE presence (
  player_id   TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  lease_until INTEGER NOT NULL
);

-- ---- invitations become a state machine ----
-- state: pending | deferred | accepted | declined | canceled ("expired" is derived from expires_at).
-- resolved_by: the player id that produced the state, or NULL when nobody or the room did.
ALTER TABLE h2h_invites ADD COLUMN state TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE h2h_invites ADD COLUMN resolved_by TEXT;
ALTER TABLE h2h_invites ADD COLUMN shown_at INTEGER;
ALTER TABLE h2h_invites ADD COLUMN updated_at INTEGER;

-- Backfill 1: an invite the old code marked used (consumed_at) was joined by its recipient.
UPDATE h2h_invites
   SET state = 'accepted', resolved_by = to_id, updated_at = consumed_at
 WHERE consumed_at IS NOT NULL;

-- Backfill 2: the old code allowed several unused invites for the same pair and direction (expired
-- ones included, they are still stored as pending). Only the newest one stays open; the older ones
-- become canceled by nobody, so the unique index below can be created.
UPDATE h2h_invites
   SET state = 'canceled'
 WHERE state = 'pending'
   AND EXISTS (
     SELECT 1 FROM h2h_invites AS newer
      WHERE newer.from_id = h2h_invites.from_id
        AND newer.to_id = h2h_invites.to_id
        AND newer.state = 'pending'
        AND (newer.created_at > h2h_invites.created_at
             OR (newer.created_at = h2h_invites.created_at AND newer.room_code > h2h_invites.room_code))
   );

-- One open invite per pair and direction.
CREATE UNIQUE INDEX idx_h2h_invites_open ON h2h_invites(from_id, to_id) WHERE state IN ('pending','deferred');

-- ---- "in a match" narrowed ----
-- active_rooms keeps a row for every seated player so "delete my data" and a merge can find the
-- room. playing = 1 is what friends are shown as `match`. A friend challenge's room writes 0 while
-- it is a lobby and after its match; every other room keeps writing rows without this column,
-- so they stay 1 as before.
ALTER TABLE active_rooms ADD COLUMN playing INTEGER NOT NULL DEFAULT 1;
