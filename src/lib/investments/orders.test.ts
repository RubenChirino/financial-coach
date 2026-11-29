import { describe, expect, it } from "vitest";
import { type CurrentHolding, largestRemainder, type PlanLine, planOrders } from "./orders";
import { TIER_SPECS } from "./tiers";
import { UNITS_SCALE } from "./types";

// Moderate baseline: 60% world equity, 30% bonds, 7% gold, 3% cash.
const EQ = { listingId: 1, securityId: 1 };
const FI = { listingId: 2, securityId: 2 };
const GOLD = { listingId: 3, securityId: 3 };
type Prices = { eq?: number | null; fi?: number | null; gold?: number | null };
const price = (p: Prices, k: keyof Prices, fallback: number) =>
  k in p ? (p[k] ?? null) : fallback;
const lines = (prices: Prices = {}) =>
  [
    { ...EQ, sleeve: "core_equity", weightBps: 6_000, unitPriceCents: price(prices, "eq", 10_000) },
    { ...FI, sleeve: "fixed_income", weightBps: 3_000, unitPriceCents: price(prices, "fi", 500) },
    {
      ...GOLD,
      sleeve: "real_assets",
      weightBps: 700,
      unitPriceCents: price(prices, "gold", 5_000),
    },
    { listingId: null, securityId: null, sleeve: "cash", weightBps: 300, unitPriceCents: null },
  ] satisfies PlanLine[];

/** A world-equity fund the plan doesn't use: same sleeve, different security. */
const otherEquity = (valueCents: number): CurrentHolding => ({
  securityId: 9,
  listingId: 9,
  sleeve: "core_equity",
  valueCents,
  unitsE8: (valueCents / 10_000) * UNITS_SCALE,
});

const budgetOf = (plan: ReturnType<typeof planOrders>) =>
  plan.lines.filter((l) => l.listingId !== null).reduce((s, l) => s + l.orderCents, 0) +
  plan.cashCents;

describe("largestRemainder", () => {
  it("splits cents exactly", () => {
    expect(largestRemainder(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(largestRemainder(1_000_001, [6_000, 3_000, 700, 300]).reduce((s, v) => s + v)).toBe(
      1_000_001,
    );
    expect(largestRemainder(0, [1, 2])).toEqual([0, 0]);
  });
});

describe("planOrders", () => {
  it("with €10k all in equity and €5k new money, buys bonds and gold, not equity", () => {
    const plan = planOrders({
      lines: lines(),
      holdings: [otherEquity(1_000_000)],
      newMoneyCents: 500_000,
    });
    const [eq, fi, gold, cash] = plan.lines;
    expect(plan.totalCents).toBe(1_500_000);
    expect(plan.outsidePlanCents).toBe(1_000_000);
    expect(eq).toMatchObject({ targetCents: 900_000, orderCents: 0, orderUnitsE8: 0 });
    expect(fi?.orderCents).toBeGreaterThan(gold?.orderCents ?? 0);
    expect(gold?.orderCents).toBeGreaterThan(0);
    // Whole units by default.
    expect((fi?.orderUnitsE8 ?? 1) % UNITS_SCALE).toBe(0);
    expect(cash?.orderCents).toBe(plan.cashCents);
    expect(budgetOf(plan)).toBe(500_000);
    expect(plan.sells).toEqual([]);
  });

  it("sums to the cent with fractional units and awkward prices", () => {
    const plan = planOrders({
      lines: lines({ eq: 12_345.67, fi: 987.65, gold: 4_321.01 }),
      holdings: [],
      newMoneyCents: 1_234_567,
      rules: { fractional: true, minOrderCents: 0 },
    });
    expect(budgetOf(plan)).toBe(1_234_567);
    for (const l of plan.lines.filter((x) => x.listingId !== null)) {
      expect(l.orderUnitsE8 % UNITS_SCALE).not.toBe(0);
      expect(l.orderCents).toBeLessThanOrEqual(l.targetCents);
    }
  });

  it("drops orders under the broker minimum and gives their money to the rest", () => {
    const base = { lines: lines(), holdings: [otherEquity(1_000_000)], newMoneyCents: 500_000 };
    const free = planOrders(base);
    const strict = planOrders({ ...base, rules: { fractional: false, minOrderCents: 100_000 } });
    const goldOf = (p: typeof free) => p.lines[2];
    expect(goldOf(free)?.orderCents).toBeGreaterThan(0);
    expect(goldOf(free)?.orderCents).toBeLessThan(100_000);
    expect(goldOf(strict)).toMatchObject({ orderCents: 0, dropped: "below_minimum" });
    expect(strict.lines[1]?.orderCents).toBeGreaterThan(free.lines[1]?.orderCents ?? 0);
    expect(budgetOf(strict)).toBe(500_000);
  });

  it("keeps money as cash when a whole unit costs more than the line's share", () => {
    const whole = planOrders({
      lines: lines({ eq: 900_000 }),
      holdings: [],
      newMoneyCents: 100_000,
    });
    expect(whole.lines[0]).toMatchObject({ orderCents: 0, dropped: "unit_too_expensive" });
    expect(whole.cashCents).toBeGreaterThanOrEqual(60_000);
    const fractional = planOrders({
      lines: lines({ eq: 900_000 }),
      holdings: [],
      newMoneyCents: 100_000,
      rules: { fractional: true, minOrderCents: 0 },
    });
    expect(fractional.lines[0]?.orderCents).toBeGreaterThan(59_000);
    const unpriced = planOrders({
      lines: lines({ gold: null }),
      holdings: [],
      newMoneyCents: 100_000,
    });
    expect(unpriced.lines[2]?.dropped).toBe("no_price");
  });

  it("buys only by default; sells beyond the band only when allowed, capped at 10%", () => {
    const holdings = [
      otherEquity(1_400_000),
      { ...FI, sleeve: "fixed_income" as const, valueCents: 100_000, unitsE8: 200 * UNITS_SCALE },
    ];
    const buysOnly = planOrders({
      lines: lines(),
      holdings,
      newMoneyCents: 0,
      spec: TIER_SPECS.moderate,
    });
    expect(buysOnly.sells).toEqual([]);
    expect(budgetOf(buysOnly)).toBe(0);

    const rebalance = planOrders({
      lines: lines(),
      holdings,
      newMoneyCents: 0,
      spec: TIER_SPECS.moderate,
      allowSells: true,
    });
    expect(rebalance.sells).toHaveLength(1);
    expect(rebalance.sells[0]).toMatchObject({ securityId: 9 });
    expect(rebalance.sellsCents).toBeLessThanOrEqual(150_000);
    expect(rebalance.sellsCents).toBeGreaterThan(100_000);
    expect(rebalance.lines[1]?.orderCents).toBeGreaterThan(0);
    expect(budgetOf(rebalance)).toBe(rebalance.sellsCents);

    // Six months of contributions would fix it: no sell.
    const patient = planOrders({
      lines: lines(),
      holdings,
      newMoneyCents: 0,
      spec: TIER_SPECS.moderate,
      allowSells: true,
      monthlyContributionCents: 1_000_000,
    });
    expect(patient.sells).toEqual([]);
  });
});
