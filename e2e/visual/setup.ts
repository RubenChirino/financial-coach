import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "../../playwright.config";
import { SESSION_COOKIE } from "../../src/lib/auth/constants";
import { LOCALE_COOKIE } from "../../src/lib/i18n/config";
import en from "../../src/messages/en.json";

/**
 * Prepares the database both sides are photographed on: a throwaway user
 * onboarded through the UI (the only way a PIN user is made), a second person
 * they add (so Settings → People and the lock screen's picker have someone to
 * show), the showcase seed (`scripts/seed-showcase.ts`, fictional data, for
 * the owner), and the owner's signed-in session, kept for the `visual`
 * project.
 *
 * Runs on the branch's code only. The base is then started on a copy of the
 * same file, so BEFORE and AFTER show the same data and the session is valid
 * on both: it lives in the database, under the same APP_SECRET.
 */

/** A throwaway PIN for a throwaway database. */
const PIN = "7294";
const NAME = "Alex";
const MEMBER = "Sam";
const MEMBER_PIN = "3816";

test("onboard a user and seed the showcase data", async ({ page, context, baseURL }) => {
  // The server words the whole flow when the page loads, before a language is
  // picked in it: without the cookie it would be in the default one, Spanish.
  await context.addCookies([{ name: LOCALE_COOKIE, value: "en", url: baseURL }]);
  const { common, onboarding, settings } = en;

  await page.goto("/onboarding");
  await page.getByRole("button", { name: onboarding.language.english }).click();
  await page.getByRole("button", { name: common.continue }).click();
  await page.getByLabel(onboarding.name.label).fill(NAME);
  await page.getByRole("button", { name: common.continue }).click();
  // Each step is waited for by its heading: the pad looks the same on both,
  // and digits typed before the second one shows are dropped.
  for (const title of [onboarding.pin.setTitle, onboarding.pin.confirmTitle]) {
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    for (const digit of PIN) await page.getByRole("button", { name: digit, exact: true }).click();
  }
  // The session is what this test is for, so it is what it waits for.
  await expect
    .poll(async () => (await context.cookies()).some(({ name }) => name === SESSION_COOKIE))
    .toBe(true);

  await page.goto("/settings");
  const people = settings.people;
  await page.getByRole("button", { name: people.add, exact: true }).click();
  await page.getByLabel(people.nameLabel, { exact: true }).fill(MEMBER);
  await page.getByLabel(people.pinLabel, { exact: true }).fill(MEMBER_PIN);
  await page.getByLabel(people.confirmPinLabel, { exact: true }).fill(MEMBER_PIN);
  await page.getByRole("button", { name: people.addSubmit, exact: true }).click();
  await expect(page.getByText(MEMBER, { exact: true })).toBeVisible();

  execFileSync("pnpm", ["db:seed:showcase"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: process.env.E2E_DB, SEED_PIN: PIN },
  });

  mkdirSync(dirname(STORAGE_STATE), { recursive: true });
  await context.storageState({ path: STORAGE_STATE });
});
