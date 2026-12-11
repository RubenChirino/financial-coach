/** How many shades a choropleth uses. */
export const MAP_BINS = 5;

/**
 * Shade for each value, 1 (least) to `MAP_BINS` (most), by rank among the
 * distinct values, so a single heavy country doesn't wash out the rest.
 * Values of 0 or less get 0: not shaded.
 */
export function mapBins(values: readonly number[]): number[] {
  const distinct = [...new Set(values.filter((v) => v > 0))].sort((a, b) => a - b);
  const bin = new Map<number, number>();
  distinct.forEach((v, i) => {
    bin.set(
      v,
      distinct.length === 1
        ? MAP_BINS
        : 1 + Math.round((i / (distinct.length - 1)) * (MAP_BINS - 1)),
    );
  });
  return values.map((v) => bin.get(v) ?? 0);
}
