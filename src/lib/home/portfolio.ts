import { utcDay } from "@/lib/accounts/series";
import { addDays } from "@/lib/investments/exchanges";
import type { PortfolioValueSeries } from "@/lib/investments/value-series-data";
import type { DatedValue } from "@/lib/networth/breakdown";

/** What Home needs from the Investments ledger. */
export interface HomePortfolio {
  /** What every amount below is in; null when there is no portfolio to add. */
  currency: string | null;
  /** Counted in net worth; null when there is none, or a holding has no price. */
  valueCents: number | null;
  /** Daily values to add to the accounts' history. */
  history: DatedValue[];
  /**
   * False when the portfolio counts today but its past values can't be drawn:
   * a net-worth line without them would jump by the whole portfolio today.
   */
  historyKnown: boolean;
  /** Net worth's line may only start here: on some earlier day a holding had no price. */
  historyFrom: string | null;
  /** There are holdings, but not every one has a price, so none is counted. */
  unpriced: boolean;
  /** The last month's values and return, for the row on Home. */
  month: { values: number[]; returnPct: number | null };
}

export const NO_PORTFOLIO: HomePortfolio = {
  currency: null,
  valueCents: null,
  history: [],
  historyKnown: true,
  historyFrom: null,
  unpriced: false,
  month: { values: [], returnPct: null },
};

/**
 * The first day of the run of consecutive days that ends at the last one.
 * A day is missing when some holding had no price, which can also happen in
 * the middle of the history.
 */
function unbrokenFrom(days: readonly string[]): string | null {
  let i = days.length - 1;
  while (i > 0 && addDays(days[i - 1] as string, 1) === days[i]) i--;
  return days[i] ?? null;
}

/**
 * Reads the value series built with every day kept (no downsampling). Its
 * days are the exchanges' own, and Asia's can already be tomorrow: those are
 * left out, since the accounts' history ends on today's UTC day.
 */
export function homePortfolio(series: PortfolioValueSeries, now: Date = new Date()): HomePortfolio {
  if (series.status === "empty") return NO_PORTFOLIO;
  if (series.valueCents === null) return { ...NO_PORTFOLIO, unpriced: true };
  const today = utcDay(now);
  const every = series.ranges.find((r) => r.range === "ALL")?.points ?? [];
  // Before leaving tomorrow out: a gap just before it still ends what's known.
  const from = series.status === "partial" ? unbrokenFrom(every.map((p) => p.day)) : null;
  const all = every.filter((p) => p.day <= today);
  const month = series.ranges.find((r) => r.range === "1M");
  return {
    currency: series.homeCurrency,
    valueCents: series.valueCents,
    history: all.map((p) => ({ date: p.day, cents: p.valueCents })),
    historyKnown: all.length > 1 || series.status === "ok",
    historyFrom: from,
    unpriced: false,
    month: {
      values: (month?.points ?? []).map((p) => p.valueCents),
      returnPct: month?.change?.pct ?? null,
    },
  };
}
