CREATE TABLE IF NOT EXISTS `invest_alerts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`security_id` integer,
	`sleeve` text,
	`analysis_id` integer,
	`origin` text NOT NULL,
	`kind` text NOT NULL,
	`action` text NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`triggers_json` text DEFAULT '[]' NOT NULL,
	`stats_json` text,
	`base_rates_json` text,
	`rationale` text,
	`counterpoint` text,
	`sources_json` text,
	`dedupe_key` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`status_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`security_id`) REFERENCES `invest_securities`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`analysis_id`) REFERENCES `invest_analyses`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_alerts_user_dedupe_uniq` ON `invest_alerts` (`user_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_alerts_user_status_idx` ON `invest_alerts` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_analyses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`skip_reason` text,
	`provider` text,
	`model` text,
	`model_digest` text,
	`prompt_hash` text,
	`inputs_hash` text,
	`inputs_json` text,
	`baseline_json` text,
	`output_json` text,
	`validation_json` text,
	`repairs` integer DEFAULT 0 NOT NULL,
	`started_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_analyses_user_started_idx` ON `invest_analyses` (`user_id`,`started_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_brokers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`fractional` integer DEFAULT false NOT NULL,
	`min_order_cents` integer DEFAULT 0 NOT NULL,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_brokers_user_idx` ON `invest_brokers` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_brokers_user_name_uniq` ON `invest_brokers` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_corporate_actions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`listing_id` integer NOT NULL,
	`type` text NOT NULL,
	`ex_date` text NOT NULL,
	`split_numerator` real,
	`split_denominator` real,
	`amount_per_unit` real,
	`currency` text,
	`pay_date` text,
	`source` text DEFAULT 'provider' NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`listing_id`) REFERENCES `invest_listings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_corporate_actions_uniq` ON `invest_corporate_actions` (`listing_id`,`type`,`ex_date`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_fx_rates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`base` text NOT NULL,
	`quote` text NOT NULL,
	`day` text NOT NULL,
	`rate` real NOT NULL,
	`source` text DEFAULT 'ecb' NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_fx_rates_pair_day_uniq` ON `invest_fx_rates` (`base`,`quote`,`day`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`user_id` integer,
	`lease_owner` text,
	`lease_until` integer,
	`last_run_at` integer,
	`last_success_at` integer,
	`last_status` text,
	`last_error` text,
	`failures` integer DEFAULT 0 NOT NULL,
	`next_run_at` integer,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_jobs_key_unique` ON `invest_jobs` (`key`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_journal` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`type` text NOT NULL,
	`analysis_id` integer,
	`recommendation_id` integer,
	`alert_id` integer,
	`transaction_id` integer,
	`security_id` integer,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_id`) REFERENCES `invest_analyses`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`recommendation_id`) REFERENCES `invest_recommendations`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`alert_id`) REFERENCES `invest_alerts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`transaction_id`) REFERENCES `invest_transactions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`security_id`) REFERENCES `invest_securities`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_journal_user_created_idx` ON `invest_journal` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_journal_user_security_idx` ON `invest_journal` (`user_id`,`security_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_listings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`symbol` text NOT NULL,
	`security_id` integer NOT NULL,
	`exchange` text NOT NULL,
	`quote_currency` text NOT NULL,
	`price_scale` real DEFAULT 1 NOT NULL,
	`timezone` text NOT NULL,
	`news_query` text,
	`investable` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'candidate' NOT NULL,
	`status_reason` text,
	`eu_regulated` integer,
	`last_price` real,
	`last_price_at` integer,
	`previous_close` real,
	`first_bar_day` text,
	`quote_fetched_at` integer,
	`history_fetched_at` integer,
	`actions_fetched_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`security_id`) REFERENCES `invest_securities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_listings_symbol_unique` ON `invest_listings` (`symbol`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_listings_security_idx` ON `invest_listings` (`security_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_news` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`security_id` integer,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`publisher` text,
	`published_at` integer NOT NULL,
	`feed` text NOT NULL,
	`language` text,
	`fetched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`security_id`) REFERENCES `invest_securities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_news_url_uniq` ON `invest_news` (`url`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_news_published_idx` ON `invest_news` (`published_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_news_security_published_idx` ON `invest_news` (`security_id`,`published_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_price_bars` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`listing_id` integer NOT NULL,
	`day` text NOT NULL,
	`open` real,
	`high` real,
	`low` real,
	`close` real NOT NULL,
	`volume` integer,
	`source` text DEFAULT 'provider' NOT NULL,
	`bad_bar` integer DEFAULT false NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`listing_id`) REFERENCES `invest_listings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_price_bars_listing_day_uniq` ON `invest_price_bars` (`listing_id`,`day`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_recommendations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`analysis_id` integer NOT NULL,
	`tier` text NOT NULL,
	`listing_id` integer NOT NULL,
	`origin` text NOT NULL,
	`replaces_listing_id` integer,
	`sleeve` text NOT NULL,
	`weight_bps` integer NOT NULL,
	`target_cents` integer NOT NULL,
	`order_cents` integer DEFAULT 0 NOT NULL,
	`order_units_e8` integer DEFAULT 0 NOT NULL,
	`currency` text NOT NULL,
	`horizon` text,
	`rationale` text,
	`key_stats_json` text,
	`sources_json` text,
	`price_at_rec` real,
	`fx_at_rec` real,
	`status` text DEFAULT 'active' NOT NULL,
	`status_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_id`) REFERENCES `invest_analyses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`listing_id`) REFERENCES `invest_listings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`replaces_listing_id`) REFERENCES `invest_listings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_recommendations_user_status_idx` ON `invest_recommendations` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_recommendations_analysis_idx` ON `invest_recommendations` (`analysis_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_securities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`isin` text,
	`name` text NOT NULL,
	`vehicle` text NOT NULL,
	`domicile` text,
	`is_ucits` integer,
	`distribution` text,
	`ter_bps` integer,
	`hedged_to` text,
	`tracks` text,
	`exposure_key` text,
	`sleeve` text,
	`leveraged` integer DEFAULT false NOT NULL,
	`fund_size_m_eur` integer,
	`ccy_exposure_json` text,
	`metadata_source` text NOT NULL,
	`confirmed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_securities_isin_uniq` ON `invest_securities` (`isin`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_settings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`jurisdiction` text DEFAULT 'ES' NOT NULL,
	`preferred_tier` text,
	`emergency_months_override` integer,
	`max_deploy_bps` integer,
	`monthly_contribution_bps` integer,
	`allow_sells` integer DEFAULT false NOT NULL,
	`auto_analysis` integer DEFAULT true NOT NULL,
	`auto_review` integer DEFAULT true NOT NULL,
	`cma_json` text,
	`inflation_bps` integer,
	`disclaimer_ack_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_settings_user_id_unique` ON `invest_settings` (`user_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invest_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`type` text NOT NULL,
	`listing_id` integer,
	`executed_at` integer NOT NULL,
	`tz` text NOT NULL,
	`requested_at` integer,
	`units_e8` integer DEFAULT 0 NOT NULL,
	`price` real,
	`price_currency` text,
	`price_source` text,
	`fx_to_home` real,
	`gross_cents` integer NOT NULL,
	`fees_cents` integer DEFAULT 0 NOT NULL,
	`withholding_cents` integer DEFAULT 0 NOT NULL,
	`currency` text NOT NULL,
	`broker_id` integer,
	`ownership` text DEFAULT 'sole' NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`external_id` text,
	`recommendation_id` integer,
	`alert_id` integer,
	`close_reason` text,
	`linked_transaction_id` integer,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`listing_id`) REFERENCES `invest_listings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`broker_id`) REFERENCES `invest_brokers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`recommendation_id`) REFERENCES `invest_recommendations`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`alert_id`) REFERENCES `invest_alerts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`linked_transaction_id`) REFERENCES `invest_transactions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_transactions_user_executed_idx` ON `invest_transactions` (`user_id`,`executed_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invest_transactions_listing_idx` ON `invest_transactions` (`listing_id`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `invest_transactions_user_external_uniq` ON `invest_transactions` (`user_id`,`external_id`);