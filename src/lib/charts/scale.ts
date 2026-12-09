/**
 * Scales and ticks. Pure, so every chart computes its geometry on the server.
 */

export interface Scale {
  (value: number): number;
  invert(px: number): number;
  domain: readonly [number, number];
  range: readonly [number, number];
}

/** Maps `domain` onto `range` linearly. A zero-width domain maps to the middle. */
export function linearScale(
  domain: readonly [number, number],
  range: readonly [number, number],
): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const dSpan = d1 - d0;
  const rSpan = r1 - r0;
  const scale = ((v: number) =>
    dSpan === 0 ? (r0 + r1) / 2 : r0 + ((v - d0) / dSpan) * rSpan) as Scale;
  scale.invert = (px: number) => (rSpan === 0 ? d0 : d0 + ((px - r0) / rSpan) * dSpan);
  scale.domain = domain;
  scale.range = range;
  return scale;
}

/** [min, max] of the finite values, or null when there are none. */
export function extent(values: readonly number[]): [number, number] | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return min <= max ? [min, max] : null;
}

/**
 * A domain with breathing room above and below, so a line never touches the
 * edge. A flat series gets a band around its value; `includeZero` keeps 0 in
 * view (bars, or a balance that crosses zero).
 */
export function paddedDomain(
  values: readonly number[],
  opts: { pad?: number; includeZero?: boolean } = {},
): [number, number] {
  const e = extent(values) ?? [0, 0];
  let [min, max] = e;
  if (opts.includeZero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  const span = max - min;
  if (span === 0) {
    const d = Math.abs(max) * 0.1 || 1;
    return [min - d, max + d];
  }
  const pad = span * (opts.pad ?? 0.08);
  return [
    opts.includeZero && min === 0 ? 0 : min - pad,
    opts.includeZero && max === 0 ? 0 : max + pad,
  ];
}

/** A round step (1, 2 or 5 × 10ⁿ) giving about `count` intervals over `span`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !(count > 0)) return 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return nice * mag;
}

/** Round ticks covering [min, max], and the widened domain they span. */
export function niceTicks(
  min: number,
  max: number,
  count = 4,
): { min: number; max: number; step: number; ticks: number[] } {
  if (min === max) {
    const d = Math.abs(min) || 1;
    return niceTicks(min - d, max + d, count);
  }
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const step = niceStep(hi - lo, count);
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  // Rounded to the step's precision, so 0.1 + 0.2 reads as 0.3.
  const digits = Math.max(0, -Math.floor(Math.log10(step)));
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toFixed(digits)));
  return { min: start, max: end, step, ticks };
}
