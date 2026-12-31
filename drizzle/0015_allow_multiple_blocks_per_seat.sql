DROP INDEX IF EXISTS `tasks_one_block_per_seat_idx`;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `tasks_work_assignee_idx` ON `tasks` (`work_id`, `assignee`);
