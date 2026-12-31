CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author TEXT NOT NULL DEFAULT '',
  seat TEXT,
  kind TEXT NOT NULL DEFAULT 'chat',
  body TEXT NOT NULL,
  task_id INTEGER,
  reply_to_id INTEGER,
  mentions TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE seat_status (
  seat TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'idle',
  note TEXT NOT NULL DEFAULT '',
  task_id INTEGER,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
