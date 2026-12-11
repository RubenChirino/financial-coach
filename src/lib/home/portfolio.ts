import type { PortfolioValueSeries } from "@/lib/investments/value-series-data";
import type { DatedValue } from "@/lib/networth/breakdown";

/** What Home needs from the Investments ledger. */
export interface HomePortfolio {
  /** Counted in net worth; null when there is none, or a holding has no price. */
  valueCents: number | null;
  /** Daily values to add to the accounts' history. */
  history: DatedValue[];
  /**
   * False when the portfolio counts today but its past values can't be drawn:
   * a net-worth line without them would jump by the whole portfolio today.
   */
  historyKnown: boolean;
  /** Net worth's line may only start here: before it, some holding had no price. */
  historyFrom: string | null;
  /** There are holdings, but not every one has a price, so none is counted. */
  unpriced: boolean;
  /** The last month's values and return, for the row on Home. */
  month: { values: number[]; returnPct: number | null };
}

export const NO_PORTFOLIO: HomePortfolio = {
  valueCents: null,
  history: [],
  historyKnown: true,
  historyFrom: null,
  unpriced: false,
  month: { values: [], returnPct: null },
};

/** Reads the value series built with every day kept (no downsampling). */
export function homePortfolio(series: PortfolioValueSeries): HomePortfolio {
  if (series.status === "empty") return NO_PORTFOLIO;
  if (series.valueCents === null) return { ...NO_PORTFOLIO, unpriced: true };
  const all = series.ranges.find((r) => r.range === "ALL")?.points ?? [];
  const month = series.ranges.find((r) => r.range === "1M");
  return {
    valueCents: series.valueCents,
    history: all.map((p) => ({ date: p.day, cents: p.valueCents })),
    historyKnown: all.length > 1 || series.status === "ok",
    historyFrom: series.status === "partial" ? (all[0]?.day ?? null) : null,
    unpriced: false,
    month: {
      values: (month?.points ?? []).map((p) => p.valueCents),
      returnPct: month?.change?.pct ?? null,
    },
  };
}
