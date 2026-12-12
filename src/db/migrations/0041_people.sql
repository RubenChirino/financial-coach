ALTER TABLE `users` ADD `role` text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `must_change_pin` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- The person who set up this install (the oldest PIN user) becomes its owner.
UPDATE `users` SET `role` = 'owner' WHERE `id` = (SELECT min(`id`) FROM `users` WHERE `pin_hash` IS NOT NULL AND `is_guest` = 0);--> statement-breakpoint
CREATE UNIQUE INDEX `users_one_owner_idx` ON `users` (`role`) WHERE "users"."role" = 'owner';--> statement-breakpoint
CREATE UNIQUE INDEX `users_person_name_idx` ON `users` (lower("name")) WHERE "users"."pin_hash" is not null and "users"."is_guest" = 0 and "users"."name" is not null;