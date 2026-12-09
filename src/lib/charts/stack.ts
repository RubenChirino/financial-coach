/**
 * Stacks several series per category. Positive values stack up from zero and
 * negative values stack down from it, so a diverging chart (income above,
 * spending below) and an ordinary stacked one share the same layout.
 */
export function stackRows(rows: readonly (readonly number[])[]): {
  /** Per row, per series: [from, to]. */
  segments: [number, number][][];
  min: number;
  max: number;
} {
  let min = 0;
  let max = 0;
  const segments = rows.map((row) => {
    let up = 0;
    let down = 0;
    return row.map((v): [number, number] => {
      if (v >= 0) {
        const seg: [number, number] = [up, up + v];
        up += v;
        return seg;
      }
      const seg: [number, number] = [down, down + v];
      down += v;
      return seg;
    });
  });
  for (const row of segments) {
    for (const [a, b] of row) {
      min = Math.min(min, a, b);
      max = Math.max(max, a, b);
    }
  }
  return { segments, min, max };
}
