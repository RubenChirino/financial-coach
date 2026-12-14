ALTER TABLE `users` ADD `cloud_llm_consent_provider` text;--> statement-breakpoint
ALTER TABLE `users` ADD `cloud_llm_consent_model` text;--> statement-breakpoint
-- A consent given before consents named their target covers the model the
-- person has chosen now (users.llm_provider / llm_model). Where those resolve
-- elsewhere (no key for that provider, hosted mode), the app asks again.
UPDATE `users` SET `cloud_llm_consent_provider` = `llm_provider`, `cloud_llm_consent_model` = `llm_model` WHERE `cloud_llm_consent_at` IS NOT NULL;