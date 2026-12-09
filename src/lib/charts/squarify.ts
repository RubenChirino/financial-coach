export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Squarified treemap (Bruls, Huizing & van Wijk): tiles `rect` with one
 * rectangle per item, area proportional to value, kept as close to square as
 * possible so small holdings stay readable. Items keep their input order in
 * the result; zero or negative values get an empty rectangle.
 */
export function squarify<T extends { value: number }>(
  items: readonly T[],
  rect: Rect,
): (T & { rect: Rect })[] {
  const out = items.map((item) => ({ ...item, rect: { x: rect.x, y: rect.y, w: 0, h: 0 } }));
  const order = items
    .map((item, i) => ({ i, value: item.value }))
    .filter((d) => d.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = order.reduce((s, d) => s + d.value, 0);
  if (total <= 0 || rect.w <= 0 || rect.h <= 0) return out;

  const scale = (rect.w * rect.h) / total;
  const area = order.map((d) => ({ i: d.i, a: d.value * scale }));
  let { x, y, w, h } = rect;

  const worst = (row: { a: number }[], side: number) => {
    let sum = 0;
    let lo = Number.POSITIVE_INFINITY;
    let hi = 0;
    for (const d of row) {
      sum += d.a;
      lo = Math.min(lo, d.a);
      hi = Math.max(hi, d.a);
    }
    const s2 = side * side;
    return Math.max((s2 * hi) / (sum * sum), (sum * sum) / (s2 * lo));
  };

  const layout = (row: { i: number; a: number }[]) => {
    const sum = row.reduce((s, d) => s + d.a, 0);
    if (w >= h) {
      // A column on the left.
      const cw = sum / h;
      let cy = y;
      for (const d of row) {
        const ch = d.a / cw;
        (out[d.i] as T & { rect: Rect }).rect = { x, y: cy, w: cw, h: ch };
        cy += ch;
      }
      x += cw;
      w -= cw;
    } else {
      // A row along the top.
      const rh = sum / w;
      let cx = x;
      for (const d of row) {
        const cw = d.a / rh;
        (out[d.i] as T & { rect: Rect }).rect = { x: cx, y, w: cw, h: rh };
        cx += cw;
      }
      y += rh;
      h -= rh;
    }
  };

  let row: { i: number; a: number }[] = [];
  for (const d of area) {
    const side = Math.min(w, h);
    if (row.length === 0 || worst([...row, d], side) <= worst(row, side)) {
      row.push(d);
    } else {
      layout(row);
      row = [d];
    }
  }
  if (row.length > 0) layout(row);
  return out;
}
