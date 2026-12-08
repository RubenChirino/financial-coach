import { describe, expect, it } from "vitest";
import { buildLots, heldUnitsAt, type LedgerTxn, priceReturnPct } from "./lots";

const U = 100_000_000;
let nextId = 1;

function txn(partial: Partial<LedgerTxn> & Pick<LedgerTxn, "type" | "executedAt">): LedgerTxn {
  return {
    id: nextId++,
    securityId: 1,
    listingId: 10,
    ownership: "sole",
    brokerId: 1,
    unitsE8: 0,
    price: null,
    fxToHome: 1,
    grossCents: 0,
    feesCents: 0,
    withholdingCents: 0,
    linkedTransactionId: null,
    splitFactor: 1,
    ...partial,
  };
}

const at = (day: string) => Date.parse(`${day}T10:00:00Z`);

function scenario() {
  nextId = 1;
  return [
    txn({
      type: "buy",
      executedAt: at("2026-01-10"),
      unitsE8: 10 * U,
      grossCents: 100_000,
      feesCents: 100,
    }),
    txn({
      type: "buy",
      executedAt: at("2026-02-10"),
      unitsE8: 5 * U,
      grossCents: 60_000,
      feesCents: 100,
    }),
    txn({
      type: "buy",
      executedAt: at("2026-03-10"),
      unitsE8: 10 * U,
      grossCents: 110_000,
      feesCents: 100,
    }),
    txn({
      type: "sell",
      executedAt: at("2026-04-10"),
      unitsE8: 12 * U,
      grossCents: 144_000,
      feesCents: 100,
    }),
    txn({
      type: "sell",
      executedAt: at("2026-05-10"),
      unitsE8: 8 * U,
      grossCents: 104_000,
      feesCents: 100,
    }),
  ];
}

describe("buildLots (FIFO)", () => {
  it("matches a hand-computed table for 3 buys and 2 partial sells", () => {
    const { open, realized, problems } = buildLots(scenario());
    expect(problems).toEqual([]);
    expect(
      realized.map((r) => [
        r.sellTxnId,
        r.buyTxnId,
        r.unitsE8 / U,
        r.costCents,
        r.proceedsCents,
        r.realizedCents,
      ]),
    ).toEqual([
      [4, 1, 10, 100_100, 119_917, 19_817],
      [4, 2, 2, 24_040, 23_983, -57],
      [5, 2, 3, 36_060, 38_963, 2_903],
      [5, 3, 5, 55_050, 64_937, 9_887],
    ]);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ buyTxnId: 3, unitsE8: 5 * U, costCents: 55_050 });
  });

  it("conserves units and cents", () => {
    const txns = scenario();
    const { open, realized } = buildLots(txns);
    const bought = txns.filter((t) => t.type === "buy").reduce((n, t) => n + t.unitsE8, 0);
    const sold = realized.reduce((n, r) => n + r.unitsE8, 0);
    expect(bought - sold).toBe(open.reduce((n, l) => n + l.unitsE8, 0));
    const proceeds = realized.reduce((n, r) => n + r.proceedsCents, 0);
    expect(proceeds).toBe(143_900 + 103_900);
  });

  it("re-matches later sells when an earlier buy is edited", () => {
    const txns = scenario();
    txns[0] = { ...(txns[0] as LedgerTxn), grossCents: 90_000 };
    expect(buildLots(txns).realized[0]?.realizedCents).toBe(119_917 - 90_100);
  });

  it("leaves exactly zero units after a full sell of fractional buys", () => {
    nextId = 1;
    const txns = [
      txn({ type: "buy", executedAt: at("2026-01-02"), unitsE8: 33_333_333, grossCents: 3_333 }),
      txn({ type: "buy", executedAt: at("2026-01-03"), unitsE8: 66_666_667, grossCents: 6_667 }),
      txn({ type: "sell", executedAt: at("2026-02-02"), unitsE8: U, grossCents: 12_000 }),
    ];
    const { open, realized } = buildLots(txns);
    expect(open).toEqual([]);
    expect(realized.reduce((n, r) => n + r.costCents, 0)).toBe(10_000);
  });

  it("matches across a split in today's basis without changing P/L", () => {
    nextId = 1;
    const txns = [
      // 10 units at 100 before a 10:1 split → 100 units at 10 today.
      txn({
        type: "buy",
        executedAt: at("2026-02-27"),
        unitsE8: 10 * U,
        price: 100,
        grossCents: 100_000,
        splitFactor: 10,
      }),
      txn({
        type: "sell",
        executedAt: at("2026-03-10"),
        unitsE8: 50 * U,
        price: 11,
        grossCents: 55_000,
      }),
    ];
    const { open, realized } = buildLots(txns);
    expect(realized[0]).toMatchObject({ unitsE8: 50 * U, costCents: 50_000, realizedCents: 5_000 });
    expect(open[0]).toMatchObject({ unitsE8: 50 * U, costCents: 50_000, entryPrice: 10 });
  });

  it("keeps separate queues per ownership and one queue across brokers", () => {
    nextId = 1;
    const txns = [
      txn({
        type: "buy",
        executedAt: at("2026-01-02"),
        unitsE8: U,
        grossCents: 1_000,
        brokerId: 1,
      }),
      txn({
        type: "buy",
        executedAt: at("2026-01-03"),
        unitsE8: U,
        grossCents: 2_000,
        brokerId: 2,
      }),
      txn({
        type: "buy",
        executedAt: at("2026-01-01"),
        unitsE8: U,
        grossCents: 9_000,
        ownership: "joint",
      }),
      // Sold at broker 2, but FIFO across brokers takes the oldest sole lot (broker 1).
      txn({
        type: "sell",
        executedAt: at("2026-02-01"),
        unitsE8: U,
        grossCents: 3_000,
        brokerId: 2,
      }),
    ];
    const { realized, open } = buildLots(txns);
    expect(realized).toHaveLength(1);
    expect(realized[0]).toMatchObject({ buyTxnId: 1, costCents: 1_000 });
    expect(open.map((l) => l.buyTxnId).sort()).toEqual([2, 3]);
  });

  it("moves lots between brokers on a transfer, keeping date and cost", () => {
    nextId = 1;
    const buy = txn({
      type: "buy",
      executedAt: at("2026-01-02"),
      unitsE8: 4 * U,
      grossCents: 4_000,
      brokerId: 1,
    });
    const out = txn({
      type: "transfer_out",
      executedAt: at("2026-03-01"),
      unitsE8: 3 * U,
      brokerId: 1,
    });
    const inn = txn({
      type: "transfer_in",
      executedAt: at("2026-03-01"),
      unitsE8: 3 * U,
      brokerId: 2,
    });
    out.linkedTransactionId = inn.id;
    inn.linkedTransactionId = out.id;
    const { open, realized, problems } = buildLots([buy, out, inn]);
    expect(problems).toEqual([]);
    expect(realized).toEqual([]);
    expect(open.map((l) => [l.brokerId, l.unitsE8 / U, l.costCents, l.openedAt])).toEqual([
      [1, 1, 1_000, at("2026-01-02")],
      [2, 3, 3_000, at("2026-01-02")],
    ]);
  });

  it("treats an unpaired incoming transfer as an acquisition and flags oversold sells", () => {
    nextId = 1;
    const txns = [
      txn({ type: "transfer_in", executedAt: at("2025-06-01"), unitsE8: U, grossCents: 5_000 }),
      txn({ type: "sell", executedAt: at("2026-01-02"), unitsE8: 3 * U, grossCents: 30_000 }),
    ];
    const { realized, problems } = buildLots(txns);
    expect(realized[0]).toMatchObject({ unitsE8: U, costCents: 5_000, proceedsCents: 10_000 });
    expect(problems).toEqual([{ txnId: 2, kind: "oversold", unitsE8: 2 * U }]);
  });

  it("reports units held at an instant", () => {
    const txns = scenario();
    expect(heldUnitsAt(txns, at("2026-04-11")).get("1:sole")).toBe(13 * U);
  });
});

describe("priceReturnPct", () => {
  const lot = (unitsE8: number, entryPrice: number | null, priceNow: number | null = 120) => ({
    unitsE8,
    entryPrice,
    priceNow,
    quoteCurrency: "USD",
  });

  it("compares today's price with the units-weighted entry price", () => {
    // 1 unit at 100 and 3 at 80: average entry 85, so 120 is +41.18%.
    expect(priceReturnPct([lot(U, 100), lot(3 * U, 80)], "USD")).toBeCloseTo(120 / 85 - 1, 10);
  });

  it("is null when a lot has no entry price or no price", () => {
    expect(priceReturnPct([lot(U, 100), lot(U, null)], "USD")).toBeNull();
    expect(priceReturnPct([lot(U, 100, null)], "USD")).toBeNull();
  });

  it("is null for lots quoted in another currency, and for no lots", () => {
    expect(
      priceReturnPct([lot(U, 100), { ...lot(U, 90), quoteCurrency: "GBP" }], "USD"),
    ).toBeNull();
    expect(priceReturnPct([], "USD")).toBeNull();
  });
});
