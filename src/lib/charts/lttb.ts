/**
 * Largest-Triangle-Three-Buckets downsampling: keeps the shape of a long
 * series (peaks and dips survive) in `threshold` points, so a five-year
 * daily series ships ~120 points instead of ~1,800.
 */
export function lttb<T>(
  data: readonly T[],
  threshold: number,
  x: (d: T) => number,
  y: (d: T) => number,
): T[] {
  const n = data.length;
  if (threshold >= n || threshold < 3) return data.slice();
  const out: T[] = [data[0] as T];
  const bucket = (n - 2) / (threshold - 2);
  let a = 0;
  for (let i = 0; i < threshold - 2; i++) {
    // The average of the next bucket is the third corner of the triangle.
    const nextStart = Math.floor((i + 1) * bucket) + 1;
    const nextEnd = Math.min(Math.floor((i + 2) * bucket) + 1, n);
    let avgX = 0;
    let avgY = 0;
    for (let j = nextStart; j < nextEnd; j++) {
      avgX += x(data[j] as T);
      avgY += y(data[j] as T);
    }
    const len = nextEnd - nextStart || 1;
    avgX /= len;
    avgY /= len;

    const start = Math.floor(i * bucket) + 1;
    const end = Math.floor((i + 1) * bucket) + 1;
    const ax = x(data[a] as T);
    const ay = y(data[a] as T);
    let best = start;
    let bestArea = -1;
    for (let j = start; j < end; j++) {
      const area = Math.abs(
        (ax - avgX) * (y(data[j] as T) - ay) - (ax - x(data[j] as T)) * (avgY - ay),
      );
      if (area > bestArea) {
        bestArea = area;
        best = j;
      }
    }
    out.push(data[best] as T);
    a = best;
  }
  out.push(data[n - 1] as T);
  return out;
}
