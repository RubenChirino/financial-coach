import { type BandGroup, bandsOf, type TierSpec } from "./tiers";
import { BPS, type Sleeve, UNITS_SCALE } from "./types";

/**
 * Turns target weights into orders for the whole portfolio. Pure.
 *
 *   total   = what is held now + the new money
 *   target  = total × weight, per line (largest-remainder cents, so they sum)
 *   order   = target − current
 *
 * New money closes the gaps, underweight lines first; nothing is sold by
 * default. A sell is suggested only when `allowSells` is on, a sleeve breaks
 * its band, and six months of contributions wouldn't bring it back; sells
 * are capped at 10% of the holdings per run. Broker rules decide whole or
 * fractional units and a minimum order: an order that can't meet them is
 * dropped and its money goes to the other lines, and whatever can't be
 * bought stays as cash. Every cent of the budget is either an order or cash.
 */

export interface PlanLine {
  /** Null for the cash line: money kept uninvested. */
  listingId: number | null;
  securityId: number | null;
  sleeve: Sleeve;
  weightBps: number;
  /** One unit in home-currency cents (may be fractional); null when unknown. */
  unitPriceCents: number | null;
}

export interface CurrentHolding {
  securityId: number;
  listingId: number;
  sleeve: Sleeve;
  valueCents: number;
  unitsE8: number;
}

export interface OrderRules {
  fractional: boolean;
  minOrderCents: number;
}

export const DEFAULT_ORDER_RULES: OrderRules = { fractional: false, minOrderCents: 0 };
export const MAX_TURNOVER_BPS = 1_000;
/** Months of contributions that may close a band break before a sell is suggested. */
export const CONTRIBUTION_MONTHS = 6;

export interface OrderInput {
  lines: readonly PlanLine[];
  holdings: readonly CurrentHolding[];
  newMoneyCents: number;
  rules?: OrderRules;
  /** Needed for sells: the bands a sleeve must break first. */
  spec?: TierSpec;
  allowSells?: boolean;
  monthlyContributionCents?: number;
  maxTurnoverBps?: number;
}

export type DropReason = "no_price" | "below_minimum" | "unit_too_expensive";

export interface OrderLine {
  listingId: number | null;
  securityId: number | null;
  sleeve: Sleeve;
  weightBps: number;
  targetCents: number;
  currentCents: number;
  /** Cents to buy (for the cash line: to keep as cash). */
  orderCents: number;
  orderUnitsE8: number;
  dropped: DropReason | null;
}

export interface SellOrder {
  listingId: number;
  securityId: number;
  sleeve: Sleeve;
  unitsE8: number;
  cents: number;
}

export interface OrderPlan {
  totalCents: number;
  currentCents: number;
  newMoneyCents: number;
  lines: OrderLine[];
  sells: SellOrder[];
  buysCents: number;
  sellsCents: number;
  /** Budget not spent on instruments: the cash sleeve, rounding and dropped orders. */
  cashCents: number;
  /** Holdings no line covers; they count toward their sleeve and are never sold by default. */
  outsidePlanCents: number;
}

/** Splits `total` cents by `weights` so the parts are integers that sum exactly. */
export function largestRemainder(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * Math.max(0, w)) / sum);
  const out = exact.map(Math.floor);
  let rest = total - out.reduce((s, v) => s + v, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; rest > 0 && k < order.length; k++, rest--) {
    const idx = (order[k] as { i: number }).i;
    out[idx] = (out[idx] as number) + 1;
  }
  return out;
}

const GROUP_SLEEVES: Readonly<Record<Exclude<BandGroup, "cash">, readonly Sleeve[]>> = {
  satellite: ["satellite"],
  equity: ["core_equity", "satellite"],
  fixed_income: ["fixed_income"],
  real_assets: ["real_assets"],
};

function unitsFor(cents: number, price: number, fractional: boolean): number {
  if (fractional) return Math.floor((cents / price) * UNITS_SCALE);
  return Math.floor(cents / price) * UNITS_SCALE;
}

interface SellInput {
  holdings: CurrentHolding[];
  lineTargets: Map<Sleeve, number>;
  sleeveCurrent: Map<Sleeve, number>;
  planned: Set<number>;
  spec: TierSpec;
  total: number;
  monthly: number;
  capCents: number;
  rules: OrderRules;
}

/** Sells for the sleeves that break their band beyond what contributions can fix. */
function planSells(input: SellInput): SellOrder[] {
  const bands = bandsOf(input.spec);
  const remaining = new Map(input.holdings.map((h) => [h.securityId, { ...h }]));
  const sells: SellOrder[] = [];
  let budget = input.capCents;
  for (const group of ["satellite", "equity", "fixed_income", "real_assets"] as const) {
    const sleeves = GROUP_SLEEVES[group];
    const current = sleeves.reduce((s, k) => s + (input.sleeveCurrent.get(k) ?? 0), 0);
    const target = sleeves.reduce((s, k) => s + (input.lineTargets.get(k) ?? 0), 0);
    const maxShare = bands[group].max / BPS;
    const breaks = current > maxShare * input.total;
    const contributionsFix =
      current <= maxShare * (input.total + CONTRIBUTION_MONTHS * input.monthly);
    if (!breaks || contributionsFix) continue;
    let excess = Math.min(current - target, budget);
    // Holdings outside the plan go first: selling them also moves toward the plan.
    const candidates = [...remaining.values()]
      .filter((h) => sleeves.includes(h.sleeve) && h.unitsE8 > 0 && h.valueCents > 0)
      .sort(
        (a, b) =>
          Number(input.planned.has(a.securityId)) - Number(input.planned.has(b.securityId)) ||
          b.valueCents - a.valueCents,
      );
    for (const h of candidates) {
      if (excess <= 0) break;
      const price = h.valueCents / (h.unitsE8 / UNITS_SCALE);
      const unitsE8 = Math.min(
        h.unitsE8,
        unitsFor(Math.min(excess, h.valueCents), price, input.rules.fractional),
      );
      if (unitsE8 <= 0) continue;
      const cents = Math.round((unitsE8 / UNITS_SCALE) * price);
      if (cents < input.rules.minOrderCents) continue;
      sells.push({
        listingId: h.listingId,
        securityId: h.securityId,
        sleeve: h.sleeve,
        unitsE8,
        cents,
      });
      h.unitsE8 -= unitsE8;
      h.valueCents -= cents;
      excess -= cents;
      budget -= cents;
      input.sleeveCurrent.set(h.sleeve, (input.sleeveCurrent.get(h.sleeve) ?? 0) - cents);
    }
  }
  return sells;
}

/** A line's gap can't exceed its sleeve's: same-sleeve holdings outside the plan already fill part of it. */
function lineGaps(
  lines: readonly PlanLine[],
  targets: readonly number[],
  lineCurrent: readonly number[],
  lineTargets: ReadonlyMap<Sleeve, number>,
  sleeveCurrent: ReadonlyMap<Sleeve, number>,
): number[] {
  const gaps = lines.map((_, i) =>
    Math.max(0, (targets[i] as number) - (lineCurrent[i] as number)),
  );
  for (const [sleeve, target] of lineTargets) {
    const idx = lines.flatMap((l, i) => (l.sleeve === sleeve ? [i] : []));
    const sleeveGap = Math.max(0, target - (sleeveCurrent.get(sleeve) ?? 0));
    const sum = idx.reduce((s, i) => s + (gaps[i] as number), 0);
    if (sum > sleeveGap && sum > 0)
      for (const i of idx) gaps[i] = ((gaps[i] as number) * sleeveGap) / sum;
  }
  return gaps;
}

interface Allocation {
  allocs: number[];
  units: number[];
  orders: number[];
  dropped: Map<number, DropReason>;
}

/** The order a line's allocation buys, or why it can't be placed. */
function placeOrder(
  alloc: number,
  price: number | null,
  rules: OrderRules,
): { units: number; cents: number } | DropReason {
  if (price === null || !(price > 0)) return "no_price";
  const units = unitsFor(alloc, price, rules.fractional);
  const cents = Math.round((units / UNITS_SCALE) * price);
  if (units <= 0) return "unit_too_expensive";
  if (cents < rules.minOrderCents) return "below_minimum";
  return { units, cents };
}

/** Splits the budget over the gaps; each pass drops lines whose order can't be placed and moves their money on. */
function allocate(
  lines: readonly PlanLine[],
  gaps: readonly number[],
  budget: number,
  rules: OrderRules,
): Allocation {
  const dropped = new Map<number, DropReason>();
  let result: Allocation = { allocs: [], units: [], orders: [], dropped };
  for (let pass = 0; pass <= lines.length; pass++) {
    const open = gaps.map((g, i) => (dropped.has(i) ? 0 : g));
    const need = open.reduce((s, g) => s + g, 0);
    const allocs = need <= budget ? open.map(Math.floor) : largestRemainder(budget, open);
    result = { allocs, units: lines.map(() => 0), orders: lines.map(() => 0), dropped };
    let changed = false;
    lines.forEach((l, i) => {
      const alloc = allocs[i] as number;
      if (l.listingId === null || alloc <= 0 || dropped.has(i)) return;
      const placed = placeOrder(alloc, l.unitPriceCents, rules);
      if (typeof placed === "string") {
        dropped.set(i, placed);
        changed = true;
        return;
      }
      result.units[i] = placed.units;
      result.orders[i] = placed.cents;
    });
    if (!changed) break;
  }
  return result;
}

/** The line one more whole unit brings closest to its target, within `leftover`; -1 for none. */
function bestTopUp(
  lines: readonly PlanLine[],
  gaps: readonly number[],
  a: Allocation,
  leftover: number,
  rules: OrderRules,
): number {
  let best = -1;
  let bestNeed = 0;
  lines.forEach((l, i) => {
    const price = l.unitPriceCents;
    if (l.listingId === null || a.dropped.has(i) || price === null || !(price > 0)) return;
    if (a.orders[i] === 0 && price < rules.minOrderCents) return;
    const need = (gaps[i] as number) - (a.orders[i] as number);
    if (price < 2 * need && Math.round(price) <= leftover && need > bestNeed) {
      best = i;
      bestNeed = need;
    }
  });
  return best;
}

/**
 * Whole units leave change: buy one more unit where that brings a line closer
 * to its target (the unit is under twice the remaining gap), biggest gap
 * first. The cash sleeve's own share is never spent. Returns the cents spent.
 */
function spendChange(
  lines: readonly PlanLine[],
  gaps: readonly number[],
  a: Allocation,
  budget: number,
  rules: OrderRules,
): number {
  let spent = a.orders.reduce((s, o) => s + o, 0);
  if (rules.fractional) return spent;
  const cashIndex = lines.findIndex((l) => l.listingId === null);
  const reserved = cashIndex >= 0 ? (a.allocs[cashIndex] as number) : 0;
  for (;;) {
    const best = bestTopUp(lines, gaps, a, budget - reserved - spent, rules);
    if (best < 0) return spent;
    const price = lines[best]?.unitPriceCents as number;
    a.units[best] = (a.units[best] as number) + UNITS_SCALE;
    const cents = Math.round(((a.units[best] as number) / UNITS_SCALE) * price);
    spent += cents - (a.orders[best] as number);
    a.orders[best] = cents;
  }
}

export function planOrders(input: OrderInput): OrderPlan {
  const rules = input.rules ?? DEFAULT_ORDER_RULES;
  const holdings = input.holdings.filter((h) => h.valueCents > 0);
  const currentCents = holdings.reduce((s, h) => s + h.valueCents, 0);
  const newMoneyCents = Math.max(0, Math.round(input.newMoneyCents));
  const totalCents = currentCents + newMoneyCents;
  const lines = input.lines;

  const targets = largestRemainder(
    totalCents,
    lines.map((l) => l.weightBps),
  );
  const planned = new Set(lines.flatMap((l) => (l.securityId === null ? [] : [l.securityId])));
  const bySecurity = new Map<number, number>();
  const sleeveCurrent = new Map<Sleeve, number>();
  for (const h of holdings) {
    bySecurity.set(h.securityId, (bySecurity.get(h.securityId) ?? 0) + h.valueCents);
    sleeveCurrent.set(h.sleeve, (sleeveCurrent.get(h.sleeve) ?? 0) + h.valueCents);
  }
  const outsidePlanCents = holdings
    .filter((h) => !planned.has(h.securityId))
    .reduce((s, h) => s + h.valueCents, 0);
  const lineTargets = new Map<Sleeve, number>();
  lines.forEach((l, i) => {
    lineTargets.set(l.sleeve, (lineTargets.get(l.sleeve) ?? 0) + (targets[i] as number));
  });

  const sells =
    input.allowSells && input.spec && currentCents > 0
      ? planSells({
          holdings,
          lineTargets,
          sleeveCurrent,
          planned,
          spec: input.spec,
          total: totalCents,
          monthly: Math.max(0, input.monthlyContributionCents ?? 0),
          capCents: Math.floor((currentCents * (input.maxTurnoverBps ?? MAX_TURNOVER_BPS)) / BPS),
          rules,
        })
      : [];
  const sellsCents = sells.reduce((s, o) => s + o.cents, 0);
  for (const o of sells)
    bySecurity.set(o.securityId, (bySecurity.get(o.securityId) ?? 0) - o.cents);

  const lineCurrent = lines.map((l) =>
    l.securityId === null ? 0 : (bySecurity.get(l.securityId) ?? 0),
  );
  const gaps = lineGaps(lines, targets, lineCurrent, lineTargets, sleeveCurrent);
  const budget = newMoneyCents + sellsCents;
  const allocation = allocate(lines, gaps, budget, rules);
  const spent = spendChange(lines, gaps, allocation, budget, rules);

  const cashCents = budget - spent;
  const out: OrderLine[] = lines.map((l, i) => ({
    listingId: l.listingId,
    securityId: l.securityId,
    sleeve: l.sleeve,
    weightBps: l.weightBps,
    targetCents: targets[i] as number,
    currentCents: lineCurrent[i] as number,
    orderCents: l.listingId === null ? cashCents : (allocation.orders[i] as number),
    orderUnitsE8: allocation.units[i] as number,
    dropped: allocation.dropped.get(i) ?? null,
  }));
  return {
    totalCents,
    currentCents,
    newMoneyCents,
    lines: out,
    sells,
    buysCents: spent,
    sellsCents,
    cashCents,
    outsidePlanCents,
  };
}
