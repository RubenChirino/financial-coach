const TAU = Math.PI * 2;
const r = (n: number) => Math.round(n * 100) / 100;

/** A point on a circle; angle 0 is 12 o'clock, increasing clockwise. */
function polar(cx: number, cy: number, radius: number, angle: number): [number, number] {
  return [cx + radius * Math.sin(angle), cy - radius * Math.cos(angle)];
}

/**
 * A ring segment from angle `a0` to `a1` (radians, clockwise from 12
 * o'clock) between `inner` and `outer` radii. A full turn is drawn as two
 * halves, since one arc can't start and end on the same point.
 */
export function arcPath(
  cx: number,
  cy: number,
  inner: number,
  outer: number,
  a0: number,
  a1: number,
): string {
  const sweep = a1 - a0;
  if (sweep <= 0) return "";
  if (sweep >= TAU - 1e-6) {
    return (
      arcPath(cx, cy, inner, outer, a0, a0 + Math.PI) +
      arcPath(cx, cy, inner, outer, a0 + Math.PI, a0 + TAU)
    );
  }
  const large = sweep > Math.PI ? 1 : 0;
  const [x0, y0] = polar(cx, cy, outer, a0);
  const [x1, y1] = polar(cx, cy, outer, a1);
  const [x2, y2] = polar(cx, cy, inner, a1);
  const [x3, y3] = polar(cx, cy, inner, a0);
  return (
    `M${r(x0)},${r(y0)}A${r(outer)},${r(outer)},0,${large},1,${r(x1)},${r(y1)}` +
    `L${r(x2)},${r(y2)}A${r(inner)},${r(inner)},0,${large},0,${r(x3)},${r(y3)}Z`
  );
}

/**
 * Start and end angles for donut segments, with `pad` radians of gap after
 * each one when there is more than one. A segment too small to survive its
 * gap keeps a sliver, so it is never silently lost.
 */
export function donutAngles(values: readonly number[], pad = 0.03): { a0: number; a1: number }[] {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  if (total <= 0) return values.map(() => ({ a0: 0, a1: 0 }));
  const shown = values.filter((v) => v > 0).length;
  const gap = shown > 1 ? pad : 0;
  let a = 0;
  return values.map((v) => {
    const sweep = (Math.max(0, v) / total) * TAU;
    const a0 = a;
    a += sweep;
    if (sweep === 0) return { a0, a1: a0 };
    const a1 = Math.max(a0 + 0.01, a - gap);
    return { a0, a1 };
  });
}
