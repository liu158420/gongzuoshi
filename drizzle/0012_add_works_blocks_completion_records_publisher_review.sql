CREATE TABLE works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'normal',
  publisher_seat TEXT NOT NULL,
  publisher_name TEXT NOT NULL DEFAULT '',
  block_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE completion_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  work_id INTEGER,
  seat TEXT,
  author TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewer_seat TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER
);
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN work_id INTEGER;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN block_index INTEGER;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN reviewer_seat TEXT;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN submitted_at INTEGER;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN accepted_at INTEGER;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN accepted_by_seat TEXT;
--> statement-breakpoint
UPDATE tasks SET reviewer_seat = created_by_seat WHERE reviewer_seat IS NULL;
