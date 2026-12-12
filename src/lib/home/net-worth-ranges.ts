import { lttb } from "@/lib/charts/lttb";
import { rangeStart, VALUE_RANGES, type ValueRange } from "@/lib/investments/value-series";

/** Enough points for a full-width line; more only adds weight to the page. */
const MAX_POINTS = 120;

export interface RangePoints {
  points: { date: string; value: number }[];
}

/**
 * The net-worth hero's series per range, oldest first, ending at today's
 * total.
 *
 * - Starts at `knownFrom`: earlier days only repeat the first known balance.
 * - Starts after the last day that left a balance out for lack of a rate, so
 *   the line never jumps because money became countable.
 * - A range is left out when the data doesn't reach back to its start (it
 *   would show the same days as All under a wrong name).
 *
 * Empty with fewer than two days to draw.
 */
export function netWorthRanges(input: {
  points: readonly { date: string; netCents: number; complete: boolean }[];
  /** The total shown as the hero figure, which the last point must equal. */
  totalCents: number;
  knownFrom: string | null;
  maxPoints?: number;
}): Partial<Record<ValueRange, RangePoints>> {
  const { points, totalCents, knownFrom, maxPoints = MAX_POINTS } = input;
  if (knownFrom === null) return {};
  const lastGap = points.reduce((last, p, i) => (p.complete ? last : i), -1);
  const days = points
    .slice(lastGap + 1)
    .filter((p) => p.date >= knownFrom)
    .map((p) => ({ date: p.date, value: p.netCents }));
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last || days.length < 2) return {};
  last.value = totalCents;

  const out: Partial<Record<ValueRange, RangePoints>> = {};
  for (const range of VALUE_RANGES) {
    const from = range === "ALL" ? first.date : rangeStart(range, last.date, first.date);
    if (from < first.date) continue;
    out[range] = {
      points: lttb(
        days.filter((d) => d.date >= from),
        maxPoints,
        (d) => Date.parse(`${d.date}T00:00:00Z`),
        (d) => d.value,
      ),
    };
  }
  return out;
}
