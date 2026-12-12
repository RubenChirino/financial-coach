import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "../../playwright.config";

/**
 * Prepares the database both sides are photographed on: a throwaway user
 * onboarded through the UI (the only way a PIN user is made), the showcase
 * seed (`scripts/seed-showcase.ts`, fictional data), and the signed-in
 * session, kept for the `visual` project.
 *
 * Runs on the branch's code only. The base is then started on a copy of the
 * same file, so BEFORE and AFTER show the same data and the session is valid
 * on both: it lives in the database, under the same APP_SECRET.
 */

/** A throwaway PIN for a throwaway database. */
const PIN = "7294";

test("onboard a user and seed the showcase data", async ({ page }) => {
  await page.goto("/onboarding");
  await page.getByRole("button", { name: /English/ }).click();
  await page.getByRole("button", { name: /^(Continue|Continuar)/ }).click();
  for (const _ of ["set", "confirm"]) {
    await expect(page.getByRole("button", { name: "7", exact: true })).toBeEnabled();
    for (const digit of PIN) await page.getByRole("button", { name: digit, exact: true }).click();
  }
  await page.getByRole("button", { name: /dashboard/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/onboarding"));

  execFileSync("pnpm", ["db:seed:showcase"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: process.env.E2E_DB, SEED_PIN: PIN },
  });

  mkdirSync(dirname(STORAGE_STATE), { recursive: true });
  await page.context().storageState({ path: STORAGE_STATE });
});
