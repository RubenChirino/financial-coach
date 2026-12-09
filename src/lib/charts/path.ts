/**
 * SVG path builders. Coordinates are rounded to 0.01px to keep markup small.
 */

export type Point = readonly [number, number];

const r = (n: number) => Math.round(n * 100) / 100;

/** Straight segments through the points. */
export function linePath(points: readonly Point[]): string {
  return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${r(x)},${r(y)}`).join("");
}

function tangents(points: readonly Point[]): number[] {
  const n = points.length;
  const slope = (i: number) => {
    const [x0, y0] = points[i] as Point;
    const [x1, y1] = points[i + 1] as Point;
    return x1 === x0 ? 0 : (y1 - y0) / (x1 - x0);
  };
  const m = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const s0 = slope(i - 1);
    const s1 = slope(i);
    // Fritsch–Carlson: flat at a turning point, so the curve never overshoots.
    if (s0 === 0 || s1 === 0 || Math.sign(s0) !== Math.sign(s1)) continue;
    const h0 = (points[i] as Point)[0] - (points[i - 1] as Point)[0];
    const h1 = (points[i + 1] as Point)[0] - (points[i] as Point)[0];
    const p = (s0 * h1 + s1 * h0) / (h0 + h1);
    m[i] = Math.sign(s0) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p));
  }
  m[0] = (3 * slope(0) - (m[1] ?? 0)) / 2;
  m[n - 1] = (3 * slope(n - 2) - (m[n - 2] ?? 0)) / 2;
  // An end tangent pointing against its segment would overshoot too.
  if (Math.sign(m[0] as number) !== Math.sign(slope(0))) m[0] = 0;
  if (Math.sign(m[n - 1] as number) !== Math.sign(slope(n - 2))) m[n - 1] = 0;
  return m;
}

/**
 * A smooth curve that passes through every point and never overshoots
 * between them (monotone cubic in x), so a balance never appears to dip
 * below its real low. Points must be sorted by x.
 */
export function monotonePath(points: readonly Point[], opts: { continued?: boolean } = {}): string {
  const head = opts.continued ? "L" : "M";
  if (points.length < 3) {
    const d = linePath(points);
    return opts.continued ? d.replace(/^M/, "L") : d;
  }
  const m = tangents(points);
  const [fx, fy] = points[0] as Point;
  let d = `${head}${r(fx)},${r(fy)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i] as Point;
    const [x1, y1] = points[i + 1] as Point;
    const dx = (x1 - x0) / 3;
    d += `C${r(x0 + dx)},${r(y0 + dx * (m[i] as number))},${r(x1 - dx)},${r(y1 - dx * (m[i + 1] as number))},${r(x1)},${r(y1)}`;
  }
  return d;
}

/** The curve, closed down to `baseline` for an area fill. */
export function areaPath(points: readonly Point[], baseline: number): string {
  if (points.length === 0) return "";
  const first = points[0] as Point;
  const last = points[points.length - 1] as Point;
  return `${monotonePath(points)}L${r(last[0])},${r(baseline)}L${r(first[0])},${r(baseline)}Z`;
}

/**
 * The region between an upper and a lower edge with the same x values, in
 * straight segments. Two curves fitted separately can cross between samples
 * even when every sample is ordered (p10 rising above p90); straight
 * segments between ordered samples never do. Draw any line meant to sit
 * inside the band (a median) with `linePath` too.
 */
export function bandPath(upper: readonly Point[], lower: readonly Point[]): string {
  if (upper.length === 0 || lower.length === 0) return "";
  return `${linePath(upper)}${linePath([...lower].reverse()).replace(/^M/, "L")}Z`;
}
