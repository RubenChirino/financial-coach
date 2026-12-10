/**
 * Split and dividend arithmetic on raw (as-traded) prices. Pure.
 *
 * Bars are stored raw, so these functions derive everything else:
 *  - a split factor carries units and prices from a trade date to today;
 *  - price-return series adjust for splits only;
 *  - total-return series adjust for splits and reinvested dividends.
 * The two series are never mixed in one number.
 */

export interface SplitLike {
  exDate: string;
  /** New units per `denominator` old units. */
  numerator: number;
  denominator: number;
}

export interface DividendLike {
  exDate: string;
  /** Cash per unit as paid at the time, in the bars' currency. */
  amountPerUnit: number;
}

/**
 * Product of the split ratios with an ex-date after `afterDay` and up to
 * `throughDay` (inclusive; open-ended when omitted). A trade on the ex-date
 * itself is already on the new basis, so its own day is excluded.
 */
export function splitFactor(
  splits: readonly SplitLike[],
  afterDay: string,
  throughDay?: string,
): number {
  let factor = 1;
  for (const s of splits) {
    if (s.exDate > afterDay && (throughDay === undefined || s.exDate <= throughDay)) {
      factor *= s.numerator / s.denominator;
    }
  }
  return factor;
}

export interface CloseLike {
  day: string;
  close: number;
}

export interface SeriesPoint {
  day: string;
  value: number;
}

/**
 * Backward-adjusted closes: the last point equals the last raw close, and
 * earlier points are scaled so day-to-day changes are true returns. Pass
 * `dividends` for a total-return series, or null for price return only.
 *
 * Growth from one bar to the next, with a split of ratio r and a dividend d
 * per new unit going ex in between: r × (close + d) / previous close.
 */
export function adjustedCloses(
  bars: readonly CloseLike[],
  splits: readonly SplitLike[],
  dividends: readonly DividendLike[] | null,
): SeriesPoint[] {
  const n = bars.length;
  if (n === 0) return [];
  const index = new Array<number>(n);
  index[0] = 1;
  for (let i = 1; i < n; i++) {
    const prev = bars[i - 1] as CloseLike;
    const cur = bars[i] as CloseLike;
    const ratio = splitFactor(splits, prev.day, cur.day);
    let dividend = 0;
    if (dividends) {
      for (const d of dividends) {
        if (d.exDate > prev.day && d.exDate <= cur.day) dividend += d.amountPerUnit;
      }
    }
    const growth = prev.close > 0 ? (ratio * (cur.close + dividend)) / prev.close : 1;
    index[i] = (index[i - 1] as number) * growth;
  }
  const last = bars[n - 1] as CloseLike;
  const lastIndex = index[n - 1] as number;
  return bars.map((b, i) => ({
    day: b.day,
    value: (last.close * (index[i] as number)) / lastIndex,
  }));
}

/**
 * Puts a series on today's split basis: `adjustedCloses` keeps the last bar
 * as traded, so a split whose ex-date comes after the last stored bar would
 * otherwise leave every point on the old basis (prices twice as high after a
 * 2-for-1). A no-op once a bar from after the split is stored.
 */
export function toTodayBasis(
  series: readonly SeriesPoint[],
  splits: readonly SplitLike[],
): SeriesPoint[] {
  const last = series[series.length - 1];
  if (!last) return [];
  const factor = splitFactor(splits, last.day);
  return factor === 1 ? [...series] : series.map((p) => ({ day: p.day, value: p.value / factor }));
}

/** Simple returns between consecutive points. */
export function returnsOf(series: readonly SeriesPoint[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < series.length; i++) {
    const prev = (series[i - 1] as SeriesPoint).value;
    out.push(prev > 0 ? (series[i] as SeriesPoint).value / prev - 1 : 0);
  }
  return out;
}
