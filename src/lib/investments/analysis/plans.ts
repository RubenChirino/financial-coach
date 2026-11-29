import {
  type CurrentHolding,
  type OrderPlan,
  type OrderRules,
  type PlanLine,
  planOrders,
} from "../orders";
import type { TierSpec } from "../tiers";
import { BPS, type Sleeve } from "../types";

/**
 * From a tier's recommended rows to priced plan lines and orders. Pure.
 * The run stores an order snapshot with each recommendation; the
 * Recommendations tab recomputes orders on every read from the same rows,
 * so they follow today's holdings, prices and money.
 */

export interface PlanRow {
  listingId: number;
  securityId: number;
  sleeve: Sleeve;
  weightBps: number;
}

/** The rows as plan lines, plus a cash line for whatever weight they leave. */
export function planLines(
  rows: readonly PlanRow[],
  unitPriceCents: (listingId: number) => number | null,
): PlanLine[] {
  const lines: PlanLine[] = rows
    .filter((r) => r.weightBps > 0)
    .map((r) => ({
      listingId: r.listingId,
      securityId: r.securityId,
      sleeve: r.sleeve,
      weightBps: r.weightBps,
      unitPriceCents: unitPriceCents(r.listingId),
    }));
  const cash = BPS - lines.reduce((s, l) => s + l.weightBps, 0);
  if (cash > 0) {
    lines.push({
      listingId: null,
      securityId: null,
      sleeve: "cash",
      weightBps: cash,
      unitPriceCents: null,
    });
  }
  return lines;
}

export interface OrderContext {
  holdings: readonly CurrentHolding[];
  newMoneyCents: number;
  rules: OrderRules;
  spec: TierSpec;
  allowSells: boolean;
  monthlyContributionCents: number;
}

export function ordersFor(lines: readonly PlanLine[], ctx: OrderContext): OrderPlan {
  return planOrders({
    lines,
    holdings: ctx.holdings,
    newMoneyCents: ctx.newMoneyCents,
    rules: ctx.rules,
    spec: ctx.spec,
    allowSells: ctx.allowSells,
    monthlyContributionCents: ctx.monthlyContributionCents,
  });
}

export interface NetOrder {
  targetCents: number;
  /** Buys minus sells, in home-currency cents. */
  cents: number;
  unitsE8: number;
}

/** Per listing in the plan: its target and its net order (a sell is negative). */
export function netOrders(plan: OrderPlan): Map<number, NetOrder> {
  const out = new Map<number, NetOrder>();
  for (const l of plan.lines) {
    if (l.listingId === null) continue;
    out.set(l.listingId, {
      targetCents: l.targetCents,
      cents: l.orderCents,
      unitsE8: l.orderUnitsE8,
    });
  }
  for (const s of plan.sells) {
    const line = out.get(s.listingId);
    if (!line) continue;
    line.cents -= s.cents;
    line.unitsE8 -= s.unitsE8;
  }
  return out;
}
