import { describe, expect, it } from "vitest";
import { lttb } from "./lttb";

const x = (d: [number, number]) => d[0];
const y = (d: [number, number]) => d[1];

describe("lttb", () => {
  const series: [number, number][] = Array.from({ length: 1000 }, (_, i) => [
    i,
    Math.sin(i / 50) * 100,
  ]);

  it("returns the requested number of points, keeping both ends", () => {
    const out = lttb(series, 100, x, y);
    expect(out).toHaveLength(100);
    expect(out[0]).toBe(series[0]);
    expect(out[99]).toBe(series[999]);
  });

  it("keeps a lone spike", () => {
    const spiky = series.map(([i, v]): [number, number] => [i, i === 501 ? 10_000 : v]);
    expect(lttb(spiky, 50, x, y).some(([i]) => i === 501)).toBe(true);
  });

  it("leaves short series alone", () => {
    expect(lttb(series.slice(0, 10), 50, x, y)).toHaveLength(10);
    expect(lttb(series.slice(0, 10), 2, x, y)).toHaveLength(10);
  });
});
