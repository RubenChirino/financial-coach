import { describe, expect, it } from "vitest";
import { squarify } from "./squarify";

describe("squarify", () => {
  const rect = { x: 0, y: 0, w: 600, h: 400 };
  const items = [6, 6, 4, 3, 2, 2, 1].map((value, i) => ({ id: i, value }));

  it("gives each item an area proportional to its value and fills the rect", () => {
    const out = squarify(items, rect);
    const total = items.reduce((s, d) => s + d.value, 0);
    let sum = 0;
    for (const d of out) {
      const area = d.rect.w * d.rect.h;
      sum += area;
      expect(area).toBeCloseTo((d.value / total) * 600 * 400, 6);
      expect(d.rect.x).toBeGreaterThanOrEqual(-1e-9);
      expect(d.rect.y).toBeGreaterThanOrEqual(-1e-9);
      expect(d.rect.x + d.rect.w).toBeLessThanOrEqual(600 + 1e-9);
      expect(d.rect.y + d.rect.h).toBeLessThanOrEqual(400 + 1e-9);
    }
    expect(sum).toBeCloseTo(600 * 400, 6);
  });

  it("keeps tiles near square", () => {
    for (const d of squarify(items, rect)) {
      const ratio = Math.max(d.rect.w / d.rect.h, d.rect.h / d.rect.w);
      expect(ratio).toBeLessThan(3);
    }
  });

  it("keeps input order and gives empty values no area", () => {
    const out = squarify(
      [
        { id: "a", value: 1 },
        { id: "b", value: 0 },
        { id: "c", value: 3 },
      ],
      rect,
    );
    expect(out.map((d) => d.id)).toEqual(["a", "b", "c"]);
    expect(out[1]?.rect.w).toBe(0);
  });

  it("returns empty rects when there is nothing to draw", () => {
    expect(squarify([{ value: 0 }], rect)[0]?.rect).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });
});
