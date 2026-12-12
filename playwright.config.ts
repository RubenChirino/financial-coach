import { defineConfig, devices } from "@playwright/test";

/**
 * The visual review: every page photographed on the PR's base and on the
 * branch, so the PR shows BEFORE / AFTER / DIFF of what changed. CI runs it
 * (`visual` in .github/workflows/ci.yml); see e2e/visual/README.md to run it
 * by hand. It is the only Playwright suite in this project.
 *
 * Projects:
 * - `setup` onboards a throwaway user through the UI, fills the database
 *   with the showcase seed and keeps the session. Run once per PR, on the
 *   branch's code, against `E2E_DB`.
 * - `visual` photographs the pages. Run twice: on the base's build with
 *   `--update-snapshots=all` (BEFORE, written to `E2E_VISUAL_DIR`), then on
 *   the branch's build, which compares against them (AFTER and DIFF).
 *
 * The app under test is a production build in `E2E_APP_DIR` (the base's
 * checkout for BEFORE, this one otherwise), started on a copy of the seeded
 * database, so both sides show exactly the same data.
 */

const port = Number(process.env.E2E_APP_PORT ?? 3800);
const baseURL = `http://localhost:${port}`;
const db = process.env.E2E_DB ?? "";
const visualDir = process.env.E2E_VISUAL_DIR ?? ".e2e-visual";
export const STORAGE_STATE = process.env.E2E_STATE ?? ".e2e-visual/state.json";

if (!db.includes("scratch")) {
  throw new Error('E2E_DB must point at a scratch database (its path must contain "scratch").');
}

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  forbidOnly: !!process.env.CI,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL,
    locale: "en-GB",
    timezoneId: "UTC",
    // The app reads it before first paint: no entry animation, no line drawing.
    reducedMotion: "reduce",
    colorScheme: "dark",
    trace: "retain-on-failure",
  },
  webServer: {
    // Loopback only: without a host, Next listens on every network interface.
    command: `pnpm exec next start --hostname 127.0.0.1 --port ${port}`,
    cwd: process.env.E2E_APP_DIR ?? ".",
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      DATABASE_URL: db,
      APP_SECRET: process.env.APP_SECRET ?? "",
      // No background jobs: the pages must show the seed, nothing newer.
      INVEST_SCHEDULER: "off",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
  projects: [
    {
      name: "setup",
      testMatch: /visual\/setup\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "visual",
      testMatch: /visual\/visual\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: STORAGE_STATE },
      snapshotPathTemplate: `${visualDir}/{arg}{ext}`,
      // A difference is the answer, not a flake: a retry would only
      // photograph the same difference again.
      retries: 0,
    },
  ],
});
