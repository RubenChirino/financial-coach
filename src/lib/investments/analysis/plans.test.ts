import { describe, expect, it } from "vitest";
import type { OrderPlan } from "../orders";
import { TIER_SPECS } from "../tiers";
import { BPS, UNITS_SCALE } from "../types";
import { netOrders, ordersFor, planLines } from "./plans";

const prices = new Map([
  [1, 10_000],
  [2, 500],
]);
const price = (id: number) => prices.get(id) ?? null;

describe("planLines", () => {
  it("prices each row and adds a cash line for the weight they leave", () => {
    const lines = planLines(
      [
        { listingId: 1, securityId: 11, sleeve: "core_equity", weightBps: 6_000 },
        { listingId: 2, securityId: 12, sleeve: "fixed_income", weightBps: 3_500 },
        { listingId: 3, securityId: 13, sleeve: "real_assets", weightBps: 0 },
      ],
      price,
    );
    expect(lines).toEqual([
      {
        listingId: 1,
        securityId: 11,
        sleeve: "core_equity",
        weightBps: 6_000,
        unitPriceCents: 10_000,
      },
      {
        listingId: 2,
        securityId: 12,
        sleeve: "fixed_income",
        weightBps: 3_500,
        unitPriceCents: 500,
      },
      { listingId: null, securityId: null, sleeve: "cash", weightBps: 500, unitPriceCents: null },
    ]);
  });

  it("adds no cash line when the rows fill the plan", () => {
    const lines = planLines(
      [{ listingId: 1, securityId: 11, sleeve: "core_equity", weightBps: BPS }],
      price,
    );
    expect(lines.map((l) => l.sleeve)).toEqual(["core_equity"]);
  });
});

describe("ordersFor", () => {
  it("spends new money on the plan in whole units and keeps the rest as cash", () => {
    const lines = planLines(
      [
        { listingId: 1, securityId: 11, sleeve: "core_equity", weightBps: 6_000 },
        { listingId: 2, securityId: 12, sleeve: "fixed_income", weightBps: 3_500 },
      ],
      price,
    );
    const plan = ordersFor(lines, {
      holdings: [],
      newMoneyCents: 100_000,
      rules: { fractional: false, minOrderCents: 0 },
      spec: TIER_SPECS.moderate,
      allowSells: false,
      monthlyContributionCents: 0,
    });
    const units = new Map(plan.lines.map((l) => [l.listingId, l.orderUnitsE8 / UNITS_SCALE]));
    expect(units.get(1)).toBe(6);
    expect(units.get(2)).toBe(70);
    expect(plan.buysCents + plan.cashCents).toBe(100_000);
  });
});

describe("netOrders", () => {
  it("nets a line's buy against a sell of the same listing", () => {
    const plan: OrderPlan = {
      totalCents: 0,
      currentCents: 0,
      newMoneyCents: 0,
      buysCents: 0,
      sellsCents: 0,
      cashCents: 0,
      outsidePlanCents: 0,
      lines: [
        {
          listingId: 1,
          securityId: 11,
          sleeve: "core_equity",
          weightBps: 6_000,
          targetCents: 50_000,
          currentCents: 40_000,
          orderCents: 10_000,
          orderUnitsE8: UNITS_SCALE,
          dropped: null,
        },
        {
          listingId: 2,
          securityId: 12,
          sleeve: "fixed_income",
          weightBps: 3_000,
          targetCents: 20_000,
          currentCents: 30_000,
          orderCents: 0,
          orderUnitsE8: 0,
          dropped: null,
        },
        {
          listingId: null,
          securityId: null,
          sleeve: "cash",
          weightBps: 1_000,
          targetCents: 0,
          currentCents: 0,
          orderCents: 0,
          orderUnitsE8: 0,
          dropped: null,
        },
      ],
      sells: [
        {
          listingId: 2,
          securityId: 12,
          sleeve: "fixed_income",
          unitsE8: 20 * UNITS_SCALE,
          cents: 10_000,
        },
        // A holding outside the plan has no line to net against.
        { listingId: 7, securityId: 17, sleeve: "satellite", unitsE8: UNITS_SCALE, cents: 5_000 },
      ],
    };
    const net = netOrders(plan);
    expect([...net.keys()]).toEqual([1, 2]);
    expect(net.get(1)).toEqual({ targetCents: 50_000, cents: 10_000, unitsE8: UNITS_SCALE });
    expect(net.get(2)).toEqual({ targetCents: 20_000, cents: -10_000, unitsE8: -20 * UNITS_SCALE });
  });
});
