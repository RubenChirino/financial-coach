export interface SeriesStats {
  first: number;
  last: number;
  min: number;
  max: number;
  minIndex: number;
  maxIndex: number;
  change: number;
  /** last / first − 1, or null when the start is zero. */
  changeRatio: number | null;
  count: number;
}

/**
 * What a screen reader needs to know about a line in one sentence: where it
 * started and ended, and its low and high. Null for an empty series.
 */
export function describeSeries(values: readonly number[]): SeriesStats | null {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return null;
  let minIndex = 0;
  let maxIndex = 0;
  finite.forEach((v, i) => {
    if (v < (finite[minIndex] as number)) minIndex = i;
    if (v > (finite[maxIndex] as number)) maxIndex = i;
  });
  const first = finite[0] as number;
  const last = finite[finite.length - 1] as number;
  return {
    first,
    last,
    min: finite[minIndex] as number,
    max: finite[maxIndex] as number,
    minIndex,
    maxIndex,
    change: last - first,
    changeRatio: first === 0 ? null : (last - first) / Math.abs(first),
    count: finite.length,
  };
}
