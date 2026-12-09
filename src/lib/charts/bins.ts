/**
 * Colour levels for heatmaps and choropleths. Quantile thresholds over the
 * non-zero magnitudes, so one huge day doesn't wash every other day out.
 */
export function quantileThresholds(values: readonly number[], levels: number): number[] {
  const mags = values
    .map(Math.abs)
    .filter((v) => v > 0 && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (mags.length === 0 || levels < 2) return [];
  const out: number[] = [];
  for (let k = 1; k < levels; k++) {
    const t = mags[Math.min(mags.length - 1, Math.floor((k / levels) * mags.length))] as number;
    if (out.length === 0 || t > (out[out.length - 1] as number)) out.push(t);
  }
  return out;
}

/**
 * 0 for nothing, then 1..thresholds.length + 1 by magnitude, signed like the
 * value (so a diverging heatmap gets −4..4).
 */
export function levelOf(value: number, thresholds: readonly number[]): number {
  if (!value || !Number.isFinite(value)) return 0;
  const mag = Math.abs(value);
  let level = 1;
  for (const t of thresholds) if (mag > t) level++;
  return Math.sign(value) * level;
}
