CREATE TABLE IF NOT EXISTS _flowplan_cf_operations(
    id TEXT PRIMARY KEY, request_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','complete')),
    result_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    committed_at TEXT
  );
CREATE TABLE IF NOT EXISTS _flowplan_cf_assertions(
    operation_id TEXT NOT NULL, position INTEGER NOT NULL,
    ok INTEGER NOT NULL CHECK(ok=1), PRIMARY KEY(operation_id,position)
  );
CREATE TABLE _flowplan_cf_probe_accounts(id TEXT PRIMARY KEY,balance INTEGER NOT NULL CHECK(balance>=0),version INTEGER NOT NULL);
CREATE TABLE _flowplan_cf_probe_entries(id TEXT PRIMARY KEY,account_id TEXT NOT NULL REFERENCES _flowplan_cf_probe_accounts(id),amount INTEGER NOT NULL);
CREATE TABLE _flowplan_cf_probe_values(id TEXT PRIMARY KEY,object_key TEXT NOT NULL,sha256 TEXT NOT NULL,bytes INTEGER NOT NULL CHECK(bytes>0));
