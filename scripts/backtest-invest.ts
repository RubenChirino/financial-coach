/**
 * Replays the Investments optimizer month by month over the prices stored in
 * the app's database, against the rules-based plan, and says which factors
 * earned their place (see src/lib/investments/analysis/backtest.ts).
 *
 *   docker compose run --rm dev pnpm backtest:invest
 *   docker compose run --rm dev pnpm backtest:invest --fee-bps 40 --home EUR
 *
 * That reads the default database. If your DATABASE_URL is in .env.local, name
 * the file, or the script replays another database than the one the app uses:
 *
 *   docker compose run --rm -e DOTENV_CONFIG_PATH=.env.local dev pnpm backtest:invest
 *
 * It only reads: prices, splits, dividends, exchange rates and macro series.
 * No holdings, no network, no AI model. It needs about two years of prices
 * before the first plan, so a database that has just started to collect them
 * has nothing to replay yet, and the script says so.
 *
 * Runs with `--conditions=react-server` (see package.json) so it can reuse
 * the app's own server modules.
 */
import "./load-env";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    home: { type: "string", default: "EUR" },
    "fee-bps": { type: "string", default: "25" },
  },
});
const home = values.home.toUpperCase();
const feeBps = Number(values["fee-bps"]);
if (!/^[A-Z]{3}$/.test(home) || !Number.isFinite(feeBps) || feeBps < 0 || feeBps > 500) {
  console.error("✗ Usage: backtest-invest [--home EUR] [--fee-bps 25]");
  process.exit(1);
}

/** Further back than any stored series. */
const YEARS = 30;

async function main() {
  const { loadUniverse } = await import("../src/lib/investments/analysis/inputs");
  const { loadHomeSeries } = await import("../src/lib/investments/series");
  const { loadMacro } = await import("../src/lib/investments/macro/store");
  const { runBacktest } = await import("../src/lib/investments/analysis/backtest");
  const { backtestReport } = await import("../src/lib/investments/analysis/backtest-report");
  const { TIERS } = await import("../src/lib/investments/types");
  const { ECB_CURRENCIES } = await import("../src/lib/currency/codes");
  const { client } = await import("../src/db/client");

  // Without rates to it every price is left out, which would look like an empty database.
  if (home !== "EUR" && !ECB_CURRENCIES.has(home)) {
    throw new Error(
      `there are no exchange rates for ${home}: use EUR or a currency the ECB quotes`,
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  const { universe } = await loadUniverse(home, new Set(), today);
  const items = universe.filter((u) => u.blocked === null);
  const series = await loadHomeSeries(
    items.map((u) => ({ id: u.listingId, currency: u.quoteCurrency })),
    home,
    { years: YEARS, today },
  );
  const macro = await loadMacro("1990-01-01");
  const result = runBacktest(
    {
      items,
      series,
      macro,
      opts: { home, jurisdiction: "ES" },
      feeRate: feeBps / 10_000,
    },
    TIERS,
    (done, total) => {
      if (process.stderr.isTTY) process.stderr.write(`\rreplaying ${done}/${total}`);
    },
  );
  if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
  if (!result) {
    const days = [...series.values()].map((s) => s.total.length).filter((n) => n > 0);
    console.info(
      `Nothing to replay yet: ${days.length} of ${items.length} instruments have prices in ${home}, the longest with ${Math.max(0, ...days)} days. ` +
        "Every part of the plan needs a fund with at least a year of weekly prices in common with the others before a first plan can be made. Factors stay as they are, unproven.",
    );
  } else {
    console.info(backtestReport(result));
  }
  client.close();
}

main().catch((err: unknown) => {
  console.error("✗", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
