ALTER TABLE `budgets` ADD `currency` text DEFAULT 'EUR' NOT NULL;--> statement-breakpoint
ALTER TABLE `goals` ADD `currency` text DEFAULT 'EUR' NOT NULL;--> statement-breakpoint
-- What an amount was typed in wasn't stored, but every screen has shown it in
-- the user's home currency: keep exactly that. A row whose user is gone keeps
-- the default.
UPDATE `budgets`
SET `currency` = (SELECT upper(`users`.`currency`) FROM `users` WHERE `users`.`id` = `budgets`.`user_id`)
WHERE EXISTS (SELECT 1 FROM `users` WHERE `users`.`id` = `budgets`.`user_id`);--> statement-breakpoint
UPDATE `goals`
SET `currency` = (SELECT upper(`users`.`currency`) FROM `users` WHERE `users`.`id` = `goals`.`user_id`)
WHERE EXISTS (SELECT 1 FROM `users` WHERE `users`.`id` = `goals`.`user_id`);
