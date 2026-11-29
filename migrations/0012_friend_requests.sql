-- Friend requests: adding a friend asks the other player, who accepts or declines.
--
-- Before this migration an add by code (and a platform match) wrote the friendship both ways at
-- once. Now it writes one row here; accepting writes the two `friends` rows and removes the
-- request, declining only removes it (src/worker/friends.js, src/worker/platforms.js).
-- Existing friendships are not touched.
--
-- `source` is how the request was made, 'code' or 'platform', and becomes the friendship's
-- source when it is accepted. Both ends cascade, so "Delete my data" removes a player's requests.
--
-- Numbered 0012 because 0011 is taken by the assigned-names change. The two are independent.
CREATE TABLE friend_requests (
  from_id    TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  to_id      TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  source     TEXT NOT NULL DEFAULT 'code',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX idx_friend_requests_to ON friend_requests(to_id, created_at);
