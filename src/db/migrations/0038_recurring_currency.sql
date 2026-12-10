ALTER TABLE `recurring_subscriptions` ADD `currency` text;--> statement-breakpoint
-- Backfill only what is certain: a user whose transactions are all in their
-- home currency can only have home-currency averages. Every other row stays
-- NULL (unit unknown) until detection runs again and stores its currency.
UPDATE `recurring_subscriptions`
SET `currency` = (
  SELECT upper(`users`.`currency`) FROM `users`
  WHERE `users`.`id` = `recurring_subscriptions`.`user_id`
)
WHERE `currency` IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM `transactions`, `users`
    WHERE `users`.`id` = `recurring_subscriptions`.`user_id`
      AND `transactions`.`user_id` = `users`.`id`
      AND upper(`transactions`.`currency`) <> upper(`users`.`currency`)
  );
