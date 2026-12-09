import { describe, expect, it } from "vitest";
import { sankeyLayout } from "./sankey";

const nodes = [
  { id: "salary", column: 0 },
  { id: "freelance", column: 0 },
  { id: "spent", column: 1 },
  { id: "saved", column: 1 },
  { id: "rent", column: 2 },
  { id: "food", column: 2 },
];
const links = [
  { source: "salary", target: "spent", value: 2000 },
  { source: "salary", target: "saved", value: 1000 },
  { source: "freelance", target: "spent", value: 500 },
  { source: "spent", target: "rent", value: 1500 },
  { source: "spent", target: "food", value: 1000 },
];

describe("sankeyLayout", () => {
  const { nodes: out, links: ribbons } = sankeyLayout(nodes, links, {
    width: 600,
    height: 300,
    nodeWidth: 10,
    gap: 10,
  });
  const node = (id: string) => out.find((n) => n.id === id)!;

  it("sizes nodes by their larger side and spreads columns across the width", () => {
    expect(node("spent").value).toBe(2500);
    expect(node("salary").x0).toBe(0);
    expect(node("spent").x0).toBe(295);
    expect(node("rent").x1).toBe(600);
  });

  it("keeps each column within the height, centred", () => {
    for (const c of [0, 1, 2]) {
      const col = out.filter((n) => n.column === c);
      expect(Math.min(...col.map((n) => n.y0))).toBeGreaterThanOrEqual(-1e-9);
      expect(Math.max(...col.map((n) => n.y1))).toBeLessThanOrEqual(300 + 1e-9);
    }
    // Column 0 and 1 carry 3,500; column 2 carries 2,500, so it sits centred.
    const col2 = out.filter((n) => n.column === 2);
    const top = Math.min(...col2.map((n) => n.y0));
    const bottom = Math.max(...col2.map((n) => n.y1));
    expect(top).toBeCloseTo(300 - bottom, 6);
  });

  it("makes ribbon widths add up to their node's height", () => {
    const fromSalary = ribbons
      .filter((l) => l.source === "salary")
      .reduce((s, l) => s + l.width, 0);
    expect(fromSalary).toBeCloseTo(node("salary").y1 - node("salary").y0, 6);
    for (const l of ribbons) expect(l.path.startsWith("M")).toBe(true);
  });

  it("drops empty links and nodes without flow", () => {
    const r = sankeyLayout(
      [
        { id: "a", column: 0 },
        { id: "b", column: 1 },
        { id: "c", column: 1 },
      ],
      [
        { source: "a", target: "b", value: 10 },
        { source: "a", target: "c", value: 0 },
        { source: "a", target: "zz", value: 5 },
      ],
      { width: 100, height: 100 },
    );
    expect(r.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(r.links).toHaveLength(1);
  });

  it("is empty with no flow at all", () => {
    expect(sankeyLayout(nodes, [], { width: 100, height: 100 })).toEqual({ nodes: [], links: [] });
  });

  it("shrinks the gaps when a column has too many nodes for them", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, column: 0 }));
    const r = sankeyLayout(
      [...many, { id: "sink", column: 1 }],
      many.map((n) => ({ source: n.id, target: "sink", value: 10 })),
      { width: 600, height: 280, gap: 12 },
    );
    expect(r.nodes).toHaveLength(26);
    expect(r.links).toHaveLength(25);
    const col0 = r.nodes.filter((n) => n.column === 0);
    expect(Math.min(...col0.map((n) => n.y0))).toBeGreaterThanOrEqual(-1e-9);
    expect(Math.max(...col0.map((n) => n.y1))).toBeLessThanOrEqual(280 + 1e-9);
    for (const n of col0) expect(n.y1 - n.y0).toBeGreaterThan(0);
  });

  it("keeps the requested gap when it fits", () => {
    const r = sankeyLayout(
      [
        { id: "a", column: 0 },
        { id: "b", column: 0 },
        { id: "c", column: 1 },
      ],
      [
        { source: "a", target: "c", value: 1 },
        { source: "b", target: "c", value: 1 },
      ],
      { width: 100, height: 100, gap: 12 },
    );
    const [a, b] = r.nodes;
    expect((b?.y0 ?? 0) - (a?.y1 ?? 0)).toBeCloseTo(12, 6);
  });
});
