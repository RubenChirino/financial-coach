import { describe, expect, it } from "vitest";
import {
  type Debt,
  isExpensive,
  minimumsOf,
  payoffOrder,
  simulatePayoff,
  suggestMonthly,
} from "./payoff";

const debt = (over: Partial<Debt> & Pick<Debt, "id">): Debt => ({
  name: `Debt ${over.id}`,
  balanceCents: 100_000,
  rateBps: 500,
  minPaymentCents: null,
  ...over,
});

describe("debt policy", () => {
  it("treats 6% or more, and an unknown rate, as expensive", () => {
    expect(isExpensive({ rateBps: 599 })).toBe(false);
    expect(isExpensive({ rateBps: 600 })).toBe(true);
    expect(isExpensive({ rateBps: null })).toBe(true);
  });

  it("orders by rate, unknown first, then the smaller balance", () => {
    const order = payoffOrder([
      debt({ id: 1, rateBps: 300 }),
      debt({ id: 2, rateBps: 2_000 }),
      debt({ id: 3, rateBps: null }),
      debt({ id: 4, rateBps: 2_000, balanceCents: 50_000 }),
    ]);
    expect(order.map((d) => d.id)).toEqual([3, 4, 2, 1]);
  });
});

describe("suggested monthly amount", () => {
  const debts = [debt({ id: 1, minPaymentCents: 10_000 }), debt({ id: 2, minPaymentCents: 5_000 })];

  it("is half the surplus, never below the minimums", () => {
    expect(minimumsOf(debts)).toBe(15_000);
    expect(suggestMonthly(debts, 80_000)).toEqual({
      cents: 40_000,
      minimumsCents: 15_000,
      source: "surplus",
    });
    expect(suggestMonthly(debts, 20_000).cents).toBe(15_000);
  });

  it("falls back to the minimums, then to nothing", () => {
    expect(suggestMonthly(debts, -5_000)).toMatchObject({ cents: 15_000, source: "minimums" });
    expect(suggestMonthly([debt({ id: 3 })], 0)).toMatchObject({ cents: null, source: "none" });
  });
});

describe("payoff simulation", () => {
  it("pays a debt without interest in whole months", () => {
    const plan = simulatePayoff([debt({ id: 1, balanceCents: 100_000, rateBps: 0 })], 30_000);
    expect(plan).toMatchObject({ months: 4, totalInterestCents: 0, belowMinimums: false });
    expect(plan.balancePoints).toEqual([100_000, 70_000, 40_000, 10_000, 0]);
  });

  it("splits what is owed by debt, in payoff order, adding up to the total", () => {
    const plan = simulatePayoff(
      [
        debt({ id: 1, balanceCents: 60_000, rateBps: 0 }),
        debt({ id: 2, balanceCents: 30_000, rateBps: 0 }),
      ],
      30_000,
    );
    expect(plan.debts.map((d) => d.id)).toEqual([2, 1]);
    expect(plan.owedPoints).toEqual([
      { month: 0, owedCents: [30_000, 60_000] },
      { month: 1, owedCents: [0, 60_000] },
      { month: 2, owedCents: [0, 30_000] },
      { month: 3, owedCents: [0, 0] },
    ]);
  });

  it("thins a long plan but keeps its first and last month", () => {
    const plan = simulatePayoff([debt({ id: 1, balanceCents: 200_000, rateBps: 0 })], 1_000);
    expect(plan.owedPoints).toHaveLength(61);
    expect(plan.owedPoints[0]).toEqual({ month: 0, owedCents: [200_000] });
    expect(plan.owedPoints.at(-1)).toEqual({ month: 200, owedCents: [0] });
    expect(plan.owedPoints.map((p) => p.owedCents[0])).toEqual(plan.balancePoints);
  });

  it("charges monthly interest and clears the expensive debt first", () => {
    const plan = simulatePayoff(
      [
        debt({ id: 1, balanceCents: 200_000, rateBps: 300, minPaymentCents: 5_000 }),
        debt({ id: 2, balanceCents: 100_000, rateBps: 2_400, minPaymentCents: 5_000 }),
      ],
      40_000,
    );
    // 24%/year is 2% a month on 1,000.00: the first month costs 20.00.
    expect(plan.months).not.toBeNull();
    const [card, loan] = plan.debts;
    expect(card?.id).toBe(2);
    expect(card?.months).toBeLessThan(loan?.months ?? 0);
    expect(card?.interestCents).toBeGreaterThan(2_000);
    expect(plan.totalInterestCents).toBe((card?.interestCents ?? 0) + (loan?.interestCents ?? 0));
  });

  it("says when the amount never beats the interest or misses the minimums", () => {
    const plan = simulatePayoff(
      [debt({ id: 1, balanceCents: 1_000_000, rateBps: 2_400, minPaymentCents: 30_000 })],
      15_000,
    );
    expect(plan).toMatchObject({ months: null, belowMinimums: true });
    expect(plan.debts[0]?.months).toBeNull();
  });

  it("flags unknown rates and leaves their interest out", () => {
    const plan = simulatePayoff([debt({ id: 1, balanceCents: 50_000, rateBps: null })], 25_000);
    expect(plan).toMatchObject({ months: 2, totalInterestCents: 0, rateUnknown: true });
  });
});
