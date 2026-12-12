import type { HeroSeries, RangeKey } from "@/components/charts/hero-chart";
import type { RangeSeries } from "./value-series";

/**
 * The value series as the hero chart's ranges: value as the line, the cost of
 * what is still held (FIFO cost basis, so sales lower it) as the dashed one,
 * and each range's change without the deposits in it (Modified Dietz, from
 * `rangeReturn`). A range whose return can't be worked out gets `null`, so
 * the hero shows no change rather than one that counts deposits as gains.
 * Client-safe and pure.
 */
export function heroRanges(
  ranges: readonly RangeSeries[],
  { withChange = true }: { withChange?: boolean } = {},
): Partial<Record<RangeKey, HeroSeries>> {
  const out: Partial<Record<RangeKey, HeroSeries>> = {};
  for (const r of ranges) {
    if (r.points.length < 2) continue;
    out[r.range] = {
      points: r.points.map((p) => ({ date: p.day, value: p.valueCents })),
      compare: r.points.map((p) => p.costCents),
      change: withChange && r.change ? { cents: r.change.gainCents, ratio: r.change.pct } : null,
    };
  }
  return out;
}

/**
 * The portfolio's figure today: its value, or with an unpriced holding the
 * priced holdings' value plus the unpriced ones' cost, which the note beside
 * it explains. Never a chart endpoint.
 */
export function portfolioFigure(portfolio: {
  totals: { valueCents: number | null };
  holdings: readonly { valueCents: number | null; costCents: number }[];
}): number {
  return (
    portfolio.totals.valueCents ??
    portfolio.holdings.reduce((sum, h) => sum + (h.valueCents ?? h.costCents), 0)
  );
}
