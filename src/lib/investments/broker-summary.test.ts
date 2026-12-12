import { describe, expect, it } from "vitest";
import { adviseFees, summarizeBrokers } from "./broker-summary";
import type { HoldingView, LotView, TxnRow } from "./portfolio";

const lot = (over: Partial<LotView>): LotView => ({
  buyTxnId: 1,
  brokerId: null,
  brokerName: null,
  openedAt: 0,
  unitsE8: 100_000_000,
  costCents: 10_000,
  entryPrice: 100,
  quoteCurrency: "EUR",
  priceNow: 120,
  fromRecommendation: false,
  valueCents: 12_000,
  unrealizedCents: 2_000,
  ...over,
});

const holding = (key: string, lots: LotView[]): HoldingView =>
  ({
    key,
    securityId: 1,
    listingId: 1,
    symbol: key.toUpperCase(),
    name: `Fund ${key}`,
    isin: null,
    quoteCurrency: "EUR",
    vehicle: "etf",
    sleeve: null,
    ownership: "sole",
    unitsE8: lots.reduce((n, l) => n + l.unitsE8, 0),
    costCents: lots.reduce((n, l) => n + l.costCents, 0),
    price: null,
    valueCents: null,
    unrealizedCents: null,
    unrealizedPct: null,
    priceEffectCents: null,
    fxEffectCents: null,
    firstBoughtAt: 0,
    lots,
  }) as HoldingView;

let nextId = 1;
const txn = (over: Partial<TxnRow>): TxnRow => ({
  id: nextId++,
  type: "buy",
  executedAt: 0,
  requestedAt: null,
  tz: "Europe/Madrid",
  listingId: 1,
  symbol: "WRLD",
  name: "World",
  quoteCurrency: "EUR",
  unitsE8: 100_000_000,
  price: 100,
  priceCurrency: "EUR",
  priceSource: "user",
  grossCents: 10_000,
  feesCents: 0,
  withholdingCents: 0,
  currency: "EUR",
  brokerId: null,
  brokerName: null,
  ownership: "sole",
  closeReason: null,
  linkedTransactionId: null,
  recommendationId: null,
  alertId: null,
  notes: null,
  ...over,
  // `in`, not `??`: null (no exchange rate) is a value to keep here.
  homeGrossCents:
    "homeGrossCents" in over ? (over.homeGrossCents ?? null) : (over.grossCents ?? 10_000),
  homeFeesCents: "homeFeesCents" in over ? (over.homeFeesCents ?? null) : (over.feesCents ?? 0),
});

const brokers = [
  { id: 1, name: "Revolut", archived: false },
  { id: 2, name: "Trade Republic", archived: false },
];

describe("summarizeBrokers", () => {
  it("splits holdings, orders and fees by broker, unassigned last", () => {
    const holdings = [
      holding("a", [lot({ brokerId: 1 }), lot({ brokerId: 2, valueCents: 30_000 })]),
      holding("b", [lot({ brokerId: null, costCents: 5_000, valueCents: 6_000 })]),
    ];
    const rows = [
      txn({ brokerId: 1, feesCents: 250 }),
      txn({ brokerId: 2, feesCents: 100 }),
      txn({ type: "fee", grossCents: 0, feesCents: 300, brokerId: 1, listingId: null }),
      txn({ brokerId: null }),
      txn({ type: "dividend", brokerId: null, grossCents: 500 }),
      txn({ type: "transfer_in", brokerId: null }),
    ];
    const { groups, unassigned } = summarizeBrokers(holdings, rows, brokers);

    expect(groups.map((g) => g.name)).toEqual(["Trade Republic", "Revolut", null]);
    const [tr, rev, none] = groups;
    expect(tr).toMatchObject({ valueCents: 30_000, orders: 1, orderFeesCents: 100 });
    expect(tr?.catalog?.key).toBe("trade-republic");
    expect(rev).toMatchObject({
      costCents: 10_000,
      valueCents: 12_000,
      unrealizedCents: 2_000,
      orderFeesCents: 250,
      otherFeesCents: 300,
    });
    expect(none?.positions.map((p) => p.key)).toEqual(["b"]);
    expect(tr?.share).toBeCloseTo(30_000 / 48_000);
    // Buys and dividends without a broker can be assigned; transfers can't.
    expect(unassigned.map((r) => r.type)).toEqual(["buy", "dividend"]);
  });

  it("adds orders and fees in the home currency, also rows in a former one", () => {
    const rows = [
      // Recorded while the home currency was EUR; the home currency is USD now.
      txn({
        brokerId: 1,
        currency: "EUR",
        grossCents: 10_000,
        feesCents: 100,
        homeGrossCents: 11_000,
        homeFeesCents: 110,
      }),
      txn({ brokerId: 1, currency: "USD", grossCents: 5_000, feesCents: 50 }),
    ];
    const [rev] = summarizeBrokers([], rows, brokers).groups;
    expect(rev).toMatchObject({ tradedCents: 16_000, orderFeesCents: 160 });
  });

  it("leaves rows without an exchange rate out of the totals and counts them", () => {
    const rows = [
      txn({ brokerId: 1, currency: "USD", grossCents: 5_000, feesCents: 50 }),
      // A GBP order and a GBP fee with no GBP→USD rate for their day.
      txn({
        brokerId: 1,
        currency: "GBP",
        grossCents: 9_000,
        feesCents: 90,
        homeGrossCents: null,
        homeFeesCents: null,
      }),
      txn({
        brokerId: 1,
        type: "fee",
        currency: "GBP",
        grossCents: 300,
        feesCents: 0,
        homeGrossCents: null,
        homeFeesCents: 0,
      }),
    ];
    const [rev] = summarizeBrokers([], rows, brokers).groups;
    expect(rev).toMatchObject({
      orders: 2,
      tradedCents: 5_000,
      orderFeesCents: 50,
      otherFeesCents: 0,
      unconverted: 2,
    });
  });

  it("gives each broker's position the price return of its own lots", () => {
    const usd = (lots: LotView[]) => ({ ...holding("nvda", lots), quoteCurrency: "USD" });
    const { groups } = summarizeBrokers(
      [
        usd([
          lot({ buyTxnId: 1, brokerId: 1, entryPrice: 100, quoteCurrency: "USD" }),
          lot({ buyTxnId: 2, brokerId: 2, entryPrice: 150, quoteCurrency: "USD" }),
        ]),
      ],
      [],
      [
        { id: 1, name: "Revolut", archived: false },
        { id: 2, name: "Trade Republic", archived: false },
      ],
    );
    const at = (id: number) => groups.find((g) => g.brokerId === id)?.positions[0];
    expect(at(1)).toMatchObject({ quoteCurrency: "USD" });
    expect(at(1)?.priceReturnPct).toBeCloseTo(0.2, 10);
    expect(at(2)?.priceReturnPct).toBeCloseTo(-0.2, 10);
  });

  it("has no shares while something is unpriced", () => {
    const holdings = [holding("a", [lot({ brokerId: 1, valueCents: null })])];
    const [g] = summarizeBrokers(holdings, [], brokers).groups;
    expect(g).toMatchObject({ valueCents: null, unrealizedCents: null, share: null });
  });
});

describe("adviseFees", () => {
  it("names the cheapest broker for the same orders when the saving matters", () => {
    // Ten €500 orders at 0.5% each: €25 in fees.
    const rows = Array.from({ length: 10 }, () =>
      txn({ brokerId: 1, grossCents: 50_000, feesCents: 250 }),
    );
    const [advice] = adviseFees(rows, brokers);
    expect(advice).toMatchObject({ brokerId: 1, orders: 10, paidCents: 2_500 });
    // Several brokers charge nothing for EUR orders; any of them is the answer.
    expect(advice?.estimateCents).toBe(0);
    expect(advice?.savingsCents).toBe(2_500);
    expect(advice?.alternative.fees).not.toBeNull();
  });

  it("stays quiet about small savings, free orders and non-EUR ledgers", () => {
    expect(adviseFees([txn({ brokerId: 2, feesCents: 100 })], brokers)).toEqual([]);
    expect(adviseFees([txn({ brokerId: 1, feesCents: 0 })], brokers)).toEqual([]);
    expect(adviseFees([txn({ brokerId: 1, feesCents: 5_000, currency: "USD" })], brokers)).toEqual(
      [],
    );
  });

  it("never suggests the broker itself", () => {
    const rows = [txn({ brokerId: 2, grossCents: 100_000, feesCents: 1_000 })];
    const [advice] = adviseFees(rows, brokers);
    expect(advice?.alternative.key).not.toBe("trade-republic");
  });
});
