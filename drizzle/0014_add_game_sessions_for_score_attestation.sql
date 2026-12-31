CREATE TABLE game_sessions (
  id TEXT PRIMARY KEY,
  seat TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
