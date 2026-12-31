CREATE TABLE seat_bindings (
  seat TEXT PRIMARY KEY,
  muse_id TEXT NOT NULL UNIQUE,
  claimed_at INTEGER NOT NULL
);
