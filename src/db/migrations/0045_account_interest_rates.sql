CREATE TABLE IF NOT EXISTS `account_interest_rates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	`rate_bps` integer,
	`catalog_key` text,
	`effective_from` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_interest_rates_user_idx` ON `account_interest_rates` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `account_interest_rates_account_day_uniq` ON `account_interest_rates` (`account_id`,`effective_from`);