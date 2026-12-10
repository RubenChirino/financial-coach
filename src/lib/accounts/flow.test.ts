import { describe, expect, it } from "vitest";
import { sankeyLayout } from "@/lib/charts/sankey";
import { buildMoneyFlow, cumulativeByDay } from "./flow";

const labels = { hub: "Income", other: "Other", saved: "Saved", drawdown: "From savings" };

/** Each node's inflow equals its outflow, except the two outer columns. */
function balanced(flow: ReturnType<typeof buildMoneyFlow>) {
  const hubIn = flow.links.filter((l) => l.target === "hub").reduce((s, l) => s + l.value, 0);
  const hubOut = flow.links.filter((l) => l.source === "hub").reduce((s, l) => s + l.value, 0);
  return hubIn === hubOut;
}

describe("buildMoneyFlow", () => {
  it("routes income through the hub to spending and what was saved", () => {
    const flow = buildMoneyFlow({
      incomes: [{ key: "payer:ACME", label: "ACME", cents: 300_000 }],
      expenses: [
        { key: "housing", label: "Housing", cents: 120_000 },
        { key: "groceries", label: "Groceries", cents: 40_000 },
      ],
      labels,
    });
    expect(flow.savedCents).toBe(140_000);
    expect(flow.nodes.map((n) => [n.id, n.column])).toEqual([
      ["in:payer:ACME", 0],
      ["hub", 1],
      ["out:housing", 2],
      ["out:groceries", 2],
      ["saved", 2],
    ]);
    expect(balanced(flow)).toBe(true);
    // The Sankey layout accepts it as is.
    expect(sankeyLayout(flow.nodes, flow.links, { width: 300, height: 200 }).nodes).toHaveLength(5);
  });

  it("adds a from-savings source when spending exceeds income", () => {
    const flow = buildMoneyFlow({
      incomes: [{ key: "payer:ACME", label: "ACME", cents: 100_000 }],
      expenses: [{ key: "travel", label: "Travel", cents: 160_000 }],
      labels,
    });
    expect(flow.savedCents).toBe(-60_000);
    expect(flow.nodes.find((n) => n.kind === "drawdown")?.cents).toBe(60_000);
    expect(flow.nodes.some((n) => n.kind === "saved")).toBe(false);
    expect(balanced(flow)).toBe(true);
  });

  it("folds the smaller items into Other and is empty without money", () => {
    const expenses = Array.from({ length: 8 }, (_, i) => ({
      key: `c${i}`,
      label: `C${i}`,
      cents: 1_000 * (i + 1),
    }));
    const flow = buildMoneyFlow({ incomes: [], expenses, labels, top: 3 });
    const right = flow.nodes.filter((n) => n.kind === "expense");
    expect(right.map((n) => n.id)).toEqual(["out:c7", "out:c6", "out:c5", "out:__other__"]);
    expect(right.at(-1)?.tone).toBe(8);
    expect(buildMoneyFlow({ incomes: [], expenses: [], labels }).nodes).toEqual([]);
  });
});

describe("buildMoneyFlow with a category called other", () => {
  it("keeps the real Other category apart from the folded remainder", () => {
    const expenses = [
      { key: "other", label: "Other", cents: 90_000 },
      ...Array.from({ length: 7 }, (_, i) => ({
        key: `c${i}`,
        label: `C${i}`,
        cents: 1_000 * (i + 1),
      })),
    ];
    const flow = buildMoneyFlow({ incomes: [], expenses, labels, top: 5 });
    const ids = flow.nodes.filter((n) => n.kind === "expense").map((n) => n.id);
    expect(ids).toContain("out:other");
    expect(ids).toContain("out:__other__");
    expect(new Set(ids).size).toBe(ids.length);
    expect(sankeyLayout(flow.nodes, flow.links, { width: 300, height: 200 }).nodes).toHaveLength(
      flow.nodes.length,
    );
  });
});

describe("cumulativeByDay", () => {
  it("runs a total over every day up to the given one", () => {
    expect(
      cumulativeByDay(
        new Map([
          [1, 5],
          [3, 10],
          [9, 99],
        ]),
        4,
      ),
    ).toEqual([5, 5, 15, 15]);
    expect(cumulativeByDay(new Map(), 0)).toEqual([]);
  });
});
