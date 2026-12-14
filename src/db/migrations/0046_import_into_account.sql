ALTER TABLE `import_batches` ADD `account_id` integer REFERENCES accounts(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `import_batches` ADD `balance_mode` text;--> statement-breakpoint
ALTER TABLE `import_batches` ADD `balance_delta_cents` integer;--> statement-breakpoint
ALTER TABLE `import_batches` ADD `balance_applied_seq` integer;
