CREATE INDEX IF NOT EXISTS `tasks_work_id_idx` ON `tasks` (`work_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `tasks_assignee_status_idx` ON `tasks` (`assignee`, `status`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `tasks_one_block_per_seat_idx` ON `tasks` (`work_id`, `assignee`) WHERE `work_id` IS NOT NULL AND `assignee` <> 'unassigned';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `completion_records_task_id_idx` ON `completion_records` (`task_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `messages_created_at_idx` ON `messages` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `messages_mentions_idx` ON `messages` (`mentions`);
