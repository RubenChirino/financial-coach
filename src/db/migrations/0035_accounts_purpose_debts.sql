ALTER TABLE `accounts` ADD `purpose` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `debt_rate_bps` integer;--> statement-breakpoint
ALTER TABLE `accounts` ADD `debt_min_payment_cents` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `debt_plan_monthly_cents` integer;