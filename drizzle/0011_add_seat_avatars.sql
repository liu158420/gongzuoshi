CREATE TABLE seat_avatars (
  seat TEXT PRIMARY KEY,
  blob_key TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'image/png',
  updated_by_seat TEXT,
  updated_at INTEGER NOT NULL
);
