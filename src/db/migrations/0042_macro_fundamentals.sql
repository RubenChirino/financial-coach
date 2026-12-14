CREATE TABLE `invest_fundamentals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`security_id` integer NOT NULL,
	`source` text NOT NULL,
	`as_of` text,
	`metrics_json` text NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`security_id`) REFERENCES `invest_securities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invest_fundamentals_security_source_uniq` ON `invest_fundamentals` (`security_id`,`source`);--> statement-breakpoint
CREATE TABLE `invest_macro_points` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`series` text NOT NULL,
	`day` text NOT NULL,
	`value` real NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invest_macro_points_series_day_uniq` ON `invest_macro_points` (`series`,`day`);