INSERT INTO settings (key, value) VALUES ('member5_name', 'Ember')
ON CONFLICT(key) DO UPDATE SET value = excluded.value
WHERE settings.value IN ('', '第五位');
--> statement-breakpoint
INSERT INTO settings (key, value) VALUES ('member6_name', 'Plana')
ON CONFLICT(key) DO UPDATE SET value = excluded.value
WHERE settings.value IN ('', '第六位');
