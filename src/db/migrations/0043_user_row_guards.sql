-- A write that lands after its person was removed is refused, and removing a
-- user takes every row that is theirs.
--
-- Migration 0013 added `user_id` to nine tables with `ALTER TABLE`, which can't
-- add the foreign key `schema.ts` declares (`category_rules` got one without
-- the cascade). These triggers do that key's work.
--
-- Triggers, not rebuilt tables: a migration runs as one transaction, where
-- `PRAGMA foreign_keys = OFF` does nothing, so the `DROP TABLE accounts` of a
-- rebuild would cascade and delete every transaction and balance snapshot.
-- Nothing here rewrites a row that stays.
--
-- For later migrations: rebuilding one of these tables drops its
-- `*_user_exists` trigger, and renaming the copy fails while `users_delete_rows`
-- names a missing table. Drop that trigger first and create both again after;
-- `user-cascade.test.ts` fails if either is missing.
--
-- First, the rows whose user is already gone. `user_id` 0 is not one of them:
-- it marks data from before 0013 that `scripts/backfill-ownership.ts` can still
-- claim. A leftover parent stays if a row that isn't a leftover hangs off it,
-- so no cascade reaches a row with an owner.
DELETE FROM `category_rules` WHERE `user_id` IS NOT NULL AND `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
DELETE FROM `transactions` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
DELETE FROM `import_batches` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`)
	AND NOT EXISTS (SELECT 1 FROM `transactions` t WHERE t.`import_batch_id` = `import_batches`.`id`);--> statement-breakpoint
DELETE FROM `recurring_subscriptions` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
DELETE FROM `goals` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
DELETE FROM `insights` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
DELETE FROM `advisor_conversations` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
DELETE FROM `travel_city_labels` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
DELETE FROM `accounts` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`)
	AND NOT EXISTS (SELECT 1 FROM `transactions` t WHERE t.`account_id` = `accounts`.`id`)
	AND NOT EXISTS (SELECT 1 FROM `balance_history` b JOIN `users` u ON u.`id` = b.`user_id` WHERE b.`account_id` = `accounts`.`id`);--> statement-breakpoint
DELETE FROM `requisitions` WHERE `user_id` <> 0 AND `user_id` NOT IN (SELECT `id` FROM `users`)
	AND NOT EXISTS (SELECT 1 FROM `accounts` a WHERE a.`requisition_id` = `requisitions`.`id`)
	AND NOT EXISTS (SELECT 1 FROM `account_link_choices` c JOIN `users` u ON u.`id` = c.`user_id` WHERE c.`requisition_id` = `requisitions`.`id`);--> statement-breakpoint
-- No row for a user who doesn't exist. `isRemovedPerson` reads the message.
CREATE TRIGGER `transactions_user_exists` BEFORE INSERT ON `transactions`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: transactions.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `import_batches_user_exists` BEFORE INSERT ON `import_batches`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: import_batches.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `recurring_subscriptions_user_exists` BEFORE INSERT ON `recurring_subscriptions`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: recurring_subscriptions.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `goals_user_exists` BEFORE INSERT ON `goals`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: goals.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `insights_user_exists` BEFORE INSERT ON `insights`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: insights.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `advisor_conversations_user_exists` BEFORE INSERT ON `advisor_conversations`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: advisor_conversations.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `travel_city_labels_user_exists` BEFORE INSERT ON `travel_city_labels`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: travel_city_labels.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `accounts_user_exists` BEFORE INSERT ON `accounts`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: accounts.user_id');
END;--> statement-breakpoint
CREATE TRIGGER `requisitions_user_exists` BEFORE INSERT ON `requisitions`
WHEN NOT EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'no such user: requisitions.user_id');
END;--> statement-breakpoint
-- Children before parents: `transactions` points at `import_batches` with NO ACTION.
CREATE TRIGGER `users_delete_rows` BEFORE DELETE ON `users`
BEGIN
	DELETE FROM `category_rules` WHERE `user_id` = OLD.`id`;
	DELETE FROM `transactions` WHERE `user_id` = OLD.`id`;
	DELETE FROM `import_batches` WHERE `user_id` = OLD.`id`;
	DELETE FROM `recurring_subscriptions` WHERE `user_id` = OLD.`id`;
	DELETE FROM `goals` WHERE `user_id` = OLD.`id`;
	DELETE FROM `insights` WHERE `user_id` = OLD.`id`;
	DELETE FROM `advisor_conversations` WHERE `user_id` = OLD.`id`;
	DELETE FROM `travel_city_labels` WHERE `user_id` = OLD.`id`;
	DELETE FROM `accounts` WHERE `user_id` = OLD.`id`;
	DELETE FROM `requisitions` WHERE `user_id` = OLD.`id`;
END;
