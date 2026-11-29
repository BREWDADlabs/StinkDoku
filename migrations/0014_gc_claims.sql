-- Game Center identity claims already accepted (src/worker/identity.js).
--
-- Apple's signed identity (publicKeyUrl, signature, salt, timestamp) is accepted for 10 minutes around its timestamp
-- (SIGNATURE_MAX_AGE_MS in src/worker/gamecenter.js). One row per accepted signature, so the same signed payload is
-- refused the second time it arrives. `claim_hash` is sha256 of the identity hash, the salt and the timestamp: it
-- holds no Game Center id and no player id, and cannot be traced back to either. A row is useless once the
-- signature's window is over (`expires_at`) and the scheduled cleanup in src/worker/index.js deletes it.
--
-- Additive only: a new table, nothing existing changes.
CREATE TABLE gc_claims (
  claim_hash TEXT PRIMARY KEY,           -- sha256 hex of (identity hash, salt, timestamp)
  expires_at INTEGER NOT NULL            -- ms; after this the signature is refused as stale anyway
);
CREATE INDEX idx_gc_claims_expires ON gc_claims(expires_at);
