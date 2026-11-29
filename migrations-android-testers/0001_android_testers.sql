-- Optional Android tester sign-up (POST /api/v1/android-tester).
--
-- This lives in its own D1 database (`stinkdoku-android-testers`, binding TESTERS), not the
-- game database, so it never mixes with player data and can be dropped after the beta.
-- Only the email the tester typed and when it was saved. No IP, no user agent, no player id.
CREATE TABLE android_testers (
  email      TEXT PRIMARY KEY,   -- trimmed + lowercased
  created_at INTEGER NOT NULL    -- ms since epoch
);
