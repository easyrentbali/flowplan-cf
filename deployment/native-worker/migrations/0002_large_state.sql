CREATE TABLE IF NOT EXISTS _flowplan_cf_large_state(
  key TEXT PRIMARY KEY, object_key TEXT NOT NULL, sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes>=0 AND bytes<=8388608),
  version INTEGER NOT NULL CHECK(version>=1)
);
