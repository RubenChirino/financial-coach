import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { PAGES } from "./pages";

/**
 * Every page photographed at a desktop and a phone width. Run on the base
 * with `--update-snapshots=all` (BEFORE), then on the branch, which compares
 * with them: Playwright keeps `-expected`, `-actual` and `-diff` images of
 * every page that differs, and `scripts/ci/visual-report.mjs` puts them in
 * the PR's description.
 *
 * Two runs of the same code must give the same pixels, or every PR would
 * show changes nobody made: both sides read the same seeded database, the
 * browser's clock is the same instant (`E2E_NOW`), motion is reduced,
 * animations and the caret are off, and fonts are waited for. Anything
 * still live can be covered with `data-visual-mask`.
 */

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844 },
];

/** The same instant on both sides; the CI job sets it once. Today at noon otherwise. */
const NOW = process.env.E2E_NOW
  ? new Date(process.env.E2E_NOW)
  : new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`);

async function photograph(page: Page, path: string, name: string) {
  const info = test.info();
  await page.clock.setFixedTime(NOW);
  await page.goto(path);
  // Signed out (the lock screen) is a broken run, not a page to compare.
  expect(new URL(page.url()).pathname, "the session was lost").not.toMatch(/^\/(lock|onboarding)/);
  await expect(page.locator("main").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);

  const options = {
    fullPage: true,
    animations: "disabled" as const,
    caret: "hide" as const,
    mask: [page.locator("[data-visual-mask]")],
  };

  // A page the base doesn't have: nothing to compare with, so it is kept as
  // `<name>-new.png` for the report to show on its own.
  if (info.config.updateSnapshots === "none" && !existsSync(info.snapshotPath(`${name}.png`))) {
    const file = info.outputPath(`${name}-new.png`);
    await page.screenshot({ ...options, path: file });
    await info.attach(`${name}-new.png`, { path: file, contentType: "image/png" });
    return;
  }

  await expect(page).toHaveScreenshot(`${name}.png`, {
    ...options,
    // Anti-aliasing differs by a few pixels between otherwise equal frames.
    maxDiffPixelRatio: 0.002,
    timeout: 30_000,
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });
    for (const { name, path } of PAGES) {
      test(name, ({ page }) => photograph(page, path, `${name}-${viewport.name}`));
    }
  });
}
