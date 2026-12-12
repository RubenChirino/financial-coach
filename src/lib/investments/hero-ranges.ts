import type { HeroSeries, RangeKey } from "@/components/charts/hero-chart";
import type { RangeSeries } from "./value-series";

/**
 * The value series as the hero chart's ranges: value as the line, money put
 * in as the dashed one, and each range's change without the deposits in it
 * (Modified Dietz, from `rangeReturn`). Client-safe and pure.
 */
export function heroRanges(ranges: readonly RangeSeries[]): Partial<Record<RangeKey, HeroSeries>> {
  const out: Partial<Record<RangeKey, HeroSeries>> = {};
  for (const r of ranges) {
    if (r.points.length < 2) continue;
    out[r.range] = {
      points: r.points.map((p) => ({ date: p.day, value: p.valueCents })),
      compare: r.points.map((p) => p.costCents),
      change: r.change ? { cents: r.change.gainCents, ratio: r.change.pct } : undefined,
    };
  }
  return out;
}
