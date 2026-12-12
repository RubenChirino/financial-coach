import { describe, expect, it } from "vitest";
import type { LedgerTxn } from "./lots";
import {
  buildValueSeries,
  rangeReturn,
  rangeStart,
  seriesByRange,
  type ValuePoint,
} from "./value-series";

const U = 100_000_000;
let nextId = 1;

function txn(over: Partial<LedgerTxn> & Pick<LedgerTxn, "type">): LedgerTxn {
  return {
    id: nextId++,
    securityId: 1,
    listingId: 10,
    ownership: "sole",
    brokerId: null,
    executedAt: Date.parse("2026-01-05T10:00:00Z"),
    unitsE8: 0,
    price: null,
    fxToHome: 1,
    grossCents: 0,
    feesCents: 0,
    withholdingCents: 0,
    linkedTransactionId: null,
    splitFactor: 1,
    ...over,
  };
}

const at = (day: string) => Date.parse(`${day}T10:00:00Z`);
const dayOf = (t: LedgerTxn) => new Date(t.executedAt).toISOString().slice(0, 10);
const prices = (points: Record<string, number>) =>
  Object.entries(points).map(([day, value]) => ({ day, value }));

describe("buildValueSeries", () => {
  it("values units at each day's close and carries the close over days without one", () => {
    const points = buildValueSeries({
      txns: [
        txn({ type: "buy", executedAt: at("2026-01-05"), unitsE8: 10 * U, grossCents: 100_000 }),
      ],
      dayOf,
      prices: new Map([[1, prices({ "2026-01-05": 100, "2026-01-06": 110, "2026-01-09": 90 })]]),
      today: "2026-01-10",
    });
    expect(points.map((p) => [p.day, p.valueCents])).toEqual([
      ["2026-01-05", 100_000],
      ["2026-01-06", 110_000],
      ["2026-01-07", 110_000],
      ["2026-01-08", 110_000],
      ["2026-01-09", 90_000],
      ["2026-01-10", 90_000],
    ]);
    expect(points.every((p) => p.costCents === 100_000)).toBe(true);
    expect(points[0]?.flowCents).toBe(100_000);
    expect(points[1]?.flowCents).toBe(0);
  });

  it("leaves a day without value while a held security has no price yet", () => {
    const points = buildValueSeries({
      txns: [txn({ type: "buy", executedAt: at("2026-01-05"), unitsE8: U, grossCents: 10_000 })],
      dayOf,
      prices: new Map([[1, prices({ "2026-01-07": 100 })]]),
      today: "2026-01-07",
    });
    expect(points.map((p) => p.valueCents)).toEqual([null, null, 10_000]);
  });

  it("takes the realized cost off the cost line on the sell's day, FIFO", () => {
    const points = buildValueSeries({
      txns: [
        txn({ type: "buy", executedAt: at("2026-01-05"), unitsE8: 10 * U, grossCents: 100_000 }),
        txn({ type: "buy", executedAt: at("2026-01-06"), unitsE8: 10 * U, grossCents: 200_000 }),
        // Sells the first lot's 10 units (cost 100,000), at 150 a unit.
        txn({ type: "sell", executedAt: at("2026-01-07"), unitsE8: 10 * U, grossCents: 150_000 }),
      ],
      dayOf,
      prices: new Map([[1, prices({ "2026-01-05": 100, "2026-01-06": 200, "2026-01-07": 150 })]]),
      today: "2026-01-07",
    });
    expect(points.map((p) => p.costCents)).toEqual([100_000, 300_000, 200_000]);
    expect(points.map((p) => p.valueCents)).toEqual([100_000, 400_000, 150_000]);
    expect(points[2]?.flowCents).toBe(-150_000);
  });

  it("counts units in today's split basis against split-adjusted closes", () => {
    // 10 units bought before a 2-for-1 split are 20 today; adjusted closes halve.
    const points = buildValueSeries({
      txns: [
        txn({
          type: "buy",
          executedAt: at("2026-01-05"),
          unitsE8: 10 * U,
          splitFactor: 2,
          grossCents: 100_000,
        }),
      ],
      dayOf,
      prices: new Map([[1, prices({ "2026-01-05": 50, "2026-01-06": 55 })]]),
      today: "2026-01-06",
    });
    expect(points.map((p) => p.valueCents)).toEqual([100_000, 110_000]);
  });

  it("moves nothing on a transfer between the user's brokers", () => {
    const out = txn({
      type: "transfer_out",
      executedAt: at("2026-01-06"),
      unitsE8: 5 * U,
      brokerId: 1,
    });
    const inn = txn({
      type: "transfer_in",
      executedAt: at("2026-01-06"),
      unitsE8: 5 * U,
      brokerId: 2,
      linkedTransactionId: out.id,
    });
    out.linkedTransactionId = inn.id;
    const points = buildValueSeries({
      txns: [
        txn({
          type: "buy",
          executedAt: at("2026-01-05"),
          unitsE8: 10 * U,
          brokerId: 1,
          grossCents: 100_000,
        }),
        out,
        inn,
      ],
      dayOf,
      prices: new Map([[1, prices({ "2026-01-05": 100 })]]),
      today: "2026-01-06",
    });
    expect(points.map((p) => [p.valueCents, p.costCents, p.flowCents])).toEqual([
      [100_000, 100_000, 100_000],
      [100_000, 100_000, 0],
    ]);
  });

  it("ends on the live total when one is given", () => {
    const points = buildValueSeries({
      txns: [txn({ type: "buy", executedAt: at("2026-01-05"), unitsE8: U, grossCents: 10_000 })],
      dayOf,
      prices: new Map([[1, prices({ "2026-01-05": 100 })]]),
      today: "2026-01-06",
      todayValueCents: 10_350,
    });
    expect(points.at(-1)?.valueCents).toBe(10_350);
    expect(points[0]?.valueCents).toBe(10_000);
  });

  it("keeps today without value when the live total has none", () => {
    const points = buildValueSeries({
      txns: [txn({ type: "buy", executedAt: at("2026-01-05"), unitsE8: U, grossCents: 10_000 })],
      dayOf,
      prices: new Map([[1, prices({ "2026-01-05": 100 })]]),
      today: "2026-01-06",
      todayValueCents: null,
    });
    expect(points.map((p) => p.valueCents)).toEqual([10_000, null]);
  });

  it("is empty without transactions", () => {
    expect(buildValueSeries({ txns: [], dayOf, prices: new Map(), today: "2026-01-06" })).toEqual(
      [],
    );
  });
});

const point = (day: string, valueCents: number | null, flowCents = 0): ValuePoint => ({
  day,
  valueCents,
  costCents: 0,
  flowCents,
});

describe("rangeReturn", () => {
  it("does not count money put in as gain", () => {
    // 1,000 grows to 1,100, then 1,000 more is added: 2,100 at the end.
    const points = [
      point("2026-01-01", 100_000),
      point("2026-01-11", 110_000),
      point("2026-01-21", 210_000, 100_000),
    ];
    const r = rangeReturn(points, "2026-01-01");
    expect(r?.gainCents).toBe(10_000);
    // The deposit on the last day weighs 0: 10,000 ÷ 100,000.
    expect(r?.pct).toBeCloseTo(0.1, 10);
  });

  it("weighs a flow by the share of the range it was invested for", () => {
    // 1,000 at the start, 1,000 added half way, 2,300 at the end: gain 300.
    const points = [
      point("2026-01-01", 100_000),
      point("2026-01-11", 200_000, 100_000),
      point("2026-01-21", 230_000),
    ];
    const r = rangeReturn(points, "2026-01-01");
    expect(r?.gainCents).toBe(30_000);
    expect(r?.pct).toBeCloseTo(30_000 / 150_000, 10);
  });

  it("measures from the last close on or before the range's first day", () => {
    const points = [point("2026-01-01", 100_000), point("2026-01-05", 120_000)];
    expect(rangeReturn(points, "2026-01-03")?.gainCents).toBe(20_000);
  });

  it("starts from nothing when the series starts inside the range", () => {
    const points = [point("2026-01-05", 100_000, 100_000), point("2026-01-06", 105_000)];
    const r = rangeReturn(points, "2026-01-01");
    expect(r?.gainCents).toBe(5_000);
    expect(r?.pct).toBeGreaterThan(0.05);
  });

  it("is null when an end has no value", () => {
    expect(rangeReturn([point("2026-01-01", null), point("2026-01-02", 5)], "2026-01-01")).toBe(
      null,
    );
    expect(rangeReturn([point("2026-01-01", 5), point("2026-01-02", null)], "2026-01-01")).toBe(
      null,
    );
  });
});

describe("rangeStart", () => {
  it("names each range's first day", () => {
    expect(rangeStart("1W", "2026-03-31", "2020-01-01")).toBe("2026-03-24");
    expect(rangeStart("1M", "2026-03-31", "2020-01-01")).toBe("2026-02-28");
    expect(rangeStart("1M", "2024-03-31", "2020-01-01")).toBe("2024-02-29");
    expect(rangeStart("3M", "2026-05-31", "2020-01-01")).toBe("2026-02-28");
    expect(rangeStart("1Y", "2024-02-29", "2020-01-01")).toBe("2023-02-28");
    expect(rangeStart("1M", "2026-01-15", "2020-01-01")).toBe("2025-12-15");
    expect(rangeStart("YTD", "2026-03-31", "2020-01-01")).toBe("2025-12-31");
    expect(rangeStart("1Y", "2026-03-31", "2020-01-01")).toBe("2025-03-31");
    expect(rangeStart("ALL", "2026-03-31", "2020-01-01")).toBe("2019-12-31");
  });
});

describe("seriesByRange", () => {
  it("gives every range valued points within the limit and a change", () => {
    const days: ValuePoint[] = [];
    for (let i = 0; i < 400; i++) {
      const d = new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
      days.push(point(d, i < 3 ? null : 100_000 + i * 100, i === 3 ? 100_000 : 0));
    }
    const today = days.at(-1)?.day as string;
    const ranges = seriesByRange(days, today, 50);
    expect(ranges.map((r) => r.range)).toEqual(["1W", "1M", "3M", "YTD", "1Y", "ALL"]);
    for (const r of ranges) {
      expect(r.points.length).toBeLessThanOrEqual(50);
      expect(r.points.at(-1)?.day).toBe(today);
      expect(r.points.every((p) => typeof p.valueCents === "number")).toBe(true);
    }
    expect(ranges[0]?.points.length).toBe(8);
    expect(ranges[0]?.change?.gainCents).toBe(700);
  });
});
