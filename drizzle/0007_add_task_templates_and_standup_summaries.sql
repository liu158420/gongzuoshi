CREATE TABLE task_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  assignee TEXT NOT NULL DEFAULT 'unassigned',
  priority TEXT NOT NULL DEFAULT 'normal',
  created_by TEXT NOT NULL DEFAULT '',
  created_by_seat TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE standup_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_days INTEGER NOT NULL DEFAULT 1,
  body TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  task_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_by_seat TEXT,
  created_at INTEGER NOT NULL
);
