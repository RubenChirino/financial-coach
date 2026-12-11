import { lttb } from "@/lib/charts/lttb";
import type { SeriesPoint } from "./adjust";
import { addDays } from "./exchanges";
import { buildLots, type LedgerTxn, ledgerOrder } from "./lots";

/**
 * The portfolio's value and cost, day by day, rebuilt from the ledger on
 * every read. Pure: the caller loads prices and converts the ledger.
 *
 *   units  each security's units in today's split basis (units × split factor),
 *          so they multiply split-adjusted closes;
 *   value  units × the security's close in home currency, carried forward
 *          over days without one (weekends, holidays, missing FX days);
 *   cost   running cost basis: each buy's cost from its day, less the cost a
 *          sell realizes (FIFO, as the lot engine matches it), from its day.
 *
 * A day on which a held security has no price yet has no value (null), so
 * the line never dips because a price is missing.
 */

const UNITS = 100_000_000;

export interface ValuePoint {
  day: string;
  /** Home-currency cents; null when a held security had no price yet. */
  valueCents: number | null;
  costCents: number;
  /**
   * Money that came into the holdings this day (positive: buys, fees,
   * transfers in from outside) or left them (negative: sell proceeds,
   * dividends paid out). Returns leave it out.
   */
  flowCents: number;
}

export interface ValueSeriesInput {
  /** The ledger with cents already in the home currency. */
  txns: readonly LedgerTxn[];
  /**
   * Day of a transaction, in one zone per security: a security's
   * transactions must keep their order across days.
   */
  dayOf: (t: LedgerTxn) => string;
  /** Split-adjusted closes in home currency per security, ascending. */
  prices: ReadonlyMap<number, readonly SeriesPoint[]>;
  today: string;
  /** Replaces today's value: the live total the portfolio hero shows; null when it has none. */
  todayValueCents?: number | null;
}

/** A transaction's money into (+) or out of (−) the holdings. Paired transfers move nothing. */
export function flowOf(t: LedgerTxn, paired: boolean): number {
  switch (t.type) {
    case "buy":
    case "fee":
      return t.grossCents + t.feesCents;
    case "transfer_in":
      return paired ? 0 : t.grossCents + t.feesCents;
    case "sell":
      return -(t.grossCents - t.feesCents);
    case "dividend":
      return -(t.grossCents - t.withholdingCents - t.feesCents);
    default:
      return 0;
  }
}

function isPaired(t: LedgerTxn, byId: ReadonlyMap<number, LedgerTxn>): boolean {
  if (t.linkedTransactionId === null) return false;
  const other = byId.get(t.linkedTransactionId);
  return (
    (t.type === "transfer_in" && other?.type === "transfer_out") ||
    (t.type === "transfer_out" && other?.type === "transfer_in")
  );
}

interface DayEvents {
  units: Map<number, number>;
  cost: number;
  flow: number;
}

type DayAt = (day: string) => DayEvents;

function addUnitsAndFlows(input: ValueSeriesInput, at: DayAt): void {
  const byId = new Map(input.txns.map((t) => [t.id, t]));
  for (const t of [...input.txns].sort(ledgerOrder)) {
    const paired = isPaired(t, byId);
    const flow = flowOf(t, paired);
    const day = input.dayOf(t);
    if (flow !== 0) at(day).flow += flow;
    if (paired || t.listingId === null) continue;
    const units = Math.round(t.unitsE8 * t.splitFactor);
    const sign = t.type === "buy" || t.type === "transfer_in" ? 1 : t.type === "sell" ? -1 : 0;
    if (sign === 0 || units === 0) continue;
    const e = at(day);
    e.units.set(t.securityId, (e.units.get(t.securityId) ?? 0) + sign * units);
  }
}

/**
 * Cost: each buy's original cost (what is still open plus what sells took)
 * from its day, less each realization from its sell's day.
 */
function addCosts(input: ValueSeriesInput, at: DayAt): void {
  const byId = new Map(input.txns.map((t) => [t.id, t]));
  const { open, realized } = buildLots(input.txns);
  const original = new Map<number, number>();
  for (const piece of [...open, ...realized])
    original.set(piece.buyTxnId, (original.get(piece.buyTxnId) ?? 0) + piece.costCents);
  for (const [buyId, cents] of original) {
    const buy = byId.get(buyId);
    if (buy) at(input.dayOf(buy)).cost += cents;
  }
  for (const r of realized) {
    const sell = byId.get(r.sellTxnId);
    if (sell) at(input.dayOf(sell)).cost -= r.costCents;
  }
}

function eventsByDay(input: ValueSeriesInput): Map<string, DayEvents> {
  const out = new Map<string, DayEvents>();
  const at: DayAt = (day) => {
    let e = out.get(day);
    if (!e) {
      e = { units: new Map(), cost: 0, flow: 0 };
      out.set(day, e);
    }
    return e;
  };
  addUnitsAndFlows(input, at);
  addCosts(input, at);
  return out;
}

/** Each security's latest close as the days advance; the cursor only moves forward. */
class PriceTape {
  private readonly cursor = new Map<number, number>();
  private readonly last = new Map<number, number>();
  constructor(private readonly prices: ValueSeriesInput["prices"]) {}

  on(sec: number, day: string): number | undefined {
    const series = this.prices.get(sec) ?? [];
    let i = this.cursor.get(sec) ?? 0;
    while (i < series.length && (series[i] as SeriesPoint).day <= day) {
      this.last.set(sec, (series[i] as SeriesPoint).value);
      i++;
    }
    this.cursor.set(sec, i);
    return this.last.get(sec);
  }
}

/** Value of the units held on `day`, or null when a held security has no price yet. */
function valueOn(day: string, held: ReadonlyMap<number, number>, tape: PriceTape): number | null {
  let value = 0;
  let missing = false;
  for (const [sec, units] of held) {
    const price = tape.on(sec, day);
    if (units === 0) continue;
    if (price === undefined) missing = true;
    else value += (units / UNITS) * price * 100;
  }
  return missing ? null : Math.round(value);
}

/** Daily points from the first transaction's day to `today`. Empty without transactions. */
export function buildValueSeries(input: ValueSeriesInput): ValuePoint[] {
  const events = eventsByDay(input);
  if (events.size === 0) return [];
  const first = [...events.keys()].sort()[0] as string;
  if (first > input.today) return [];

  const held = new Map<number, number>();
  const tape = new PriceTape(input.prices);
  const points: ValuePoint[] = [];
  let cost = 0;

  for (let day = first; day <= input.today; day = addDays(day, 1)) {
    const e = events.get(day);
    cost += e?.cost ?? 0;
    for (const [sec, delta] of e?.units ?? []) {
      // An oversold sell can't take units below zero.
      held.set(sec, Math.max(0, (held.get(sec) ?? 0) + delta));
    }
    points.push({
      day,
      valueCents: valueOn(day, held, tape),
      costCents: cost,
      flowCents: e?.flow ?? 0,
    });
  }

  const last = points[points.length - 1];
  // An explicit null (the portfolio can't value today) is kept as null.
  if (last && input.todayValueCents !== undefined) last.valueCents = input.todayValueCents;
  return points;
}

/**
 * The listing that prices each security over time: the one with the most
 * units bought, so a security listed on two exchanges has one price line.
 */
export function pricingListings(txns: readonly LedgerTxn[]): Map<number, number> {
  const units = new Map<number, Map<number, number>>();
  for (const t of txns) {
    if (t.listingId === null || (t.type !== "buy" && t.type !== "transfer_in")) continue;
    const bySec = units.get(t.securityId) ?? new Map<number, number>();
    bySec.set(t.listingId, (bySec.get(t.listingId) ?? 0) + t.unitsE8 * t.splitFactor);
    units.set(t.securityId, bySec);
  }
  const out = new Map<number, number>();
  for (const [sec, bySec] of units) {
    const best = [...bySec].sort((a, b) => b[1] - a[1])[0];
    if (best) out.set(sec, best[0]);
  }
  return out;
}

export interface RangeReturn {
  /** Value change less the money put in or taken out over the range. */
  gainCents: number;
  /** Modified Dietz return; null when nothing was invested over the range. */
  pct: number | null;
}

/**
 * Return between two points of a value series, by Modified Dietz: money put
 * in during the range is not counted as gain, and each flow weighs by the
 * share of the range it was invested for. Flows are taken at the end of their
 * day, so the start day's are already in the start value.
 *
 *   gain = V1 − V0 − F        pct = gain ÷ (V0 + Σ wᵢ·Fᵢ),  wᵢ = (T − tᵢ) ÷ T
 */
export function rangeReturn(
  points: readonly ValuePoint[],
  fromDay: string,
  toDay?: string,
): RangeReturn | null {
  const end = toDay ?? points[points.length - 1]?.day;
  if (end === undefined) return null;
  // Start at the last point on or before `fromDay` (the range starts from
  // that close), or the first point when the series starts later.
  let s = -1;
  for (let i = 0; i < points.length && (points[i] as ValuePoint).day <= fromDay; i++) s = i;
  let startValue = 0;
  let startDay = fromDay;
  let first = 0;
  if (s >= 0) {
    const start = points[s] as ValuePoint;
    if (start.valueCents === null) return null;
    startValue = start.valueCents;
    startDay = start.day;
    first = s + 1;
  }
  let e = -1;
  for (let i = 0; i < points.length && (points[i] as ValuePoint).day <= end; i++) e = i;
  const last = points[e];
  if (!last || last.valueCents === null || e < first - 1) return null;

  const span = Math.max(1, dayDiff(startDay, last.day));
  let flows = 0;
  let weighted = 0;
  for (let i = first; i <= e; i++) {
    const p = points[i] as ValuePoint;
    if (p.flowCents === 0) continue;
    flows += p.flowCents;
    weighted += ((span - dayDiff(startDay, p.day)) / span) * p.flowCents;
  }
  const gainCents = last.valueCents - startValue - flows;
  const base = startValue + weighted;
  return { gainCents, pct: base > 0 ? gainCents / base : null };
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export const VALUE_RANGES = ["1W", "1M", "3M", "YTD", "1Y", "ALL"] as const;
export type ValueRange = (typeof VALUE_RANGES)[number];

/** First day of a range ending `today`; the range's change is measured from the close before. */
export function rangeStart(range: ValueRange, today: string, firstDay: string): string {
  const months = (n: number) => {
    // Clamped to the target month's last day: 31 March less a month is 28 February.
    const [y, m, day] = today.split("-").map(Number) as [number, number, number];
    const first = new Date(Date.UTC(y, m - 1 - n, 1));
    const lastDay = new Date(
      Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
    ).getUTCDate();
    first.setUTCDate(Math.min(day, lastDay));
    return first.toISOString().slice(0, 10);
  };
  switch (range) {
    case "1W":
      return addDays(today, -7);
    case "1M":
      return months(1);
    case "3M":
      return months(3);
    case "YTD":
      return addDays(`${today.slice(0, 4)}-01-01`, -1);
    case "1Y":
      return months(12);
    default:
      // From nothing, so the first day's buys and fees count as money put in.
      return addDays(firstDay, -1);
  }
}

export interface RangeSeries {
  range: ValueRange;
  /** Days with a value only, downsampled to at most `maxPoints`. */
  points: { day: string; valueCents: number; costCents: number }[];
  change: RangeReturn | null;
}

/** One series per range, sharing the daily points, each with its own change. */
export function seriesByRange(
  points: readonly ValuePoint[],
  today: string,
  maxPoints = 120,
): RangeSeries[] {
  const firstDay = points[0]?.day ?? today;
  return VALUE_RANGES.map((range) => {
    const from = rangeStart(range, today, firstDay);
    let s = 0;
    for (let i = 0; i < points.length && (points[i] as ValuePoint).day <= from; i++) s = i;
    const valued = points
      .slice(s)
      .filter((p): p is ValuePoint & { valueCents: number } => p.valueCents !== null)
      .map((p) => ({ day: p.day, valueCents: p.valueCents, costCents: p.costCents }));
    return {
      range,
      points: lttb(
        valued,
        maxPoints,
        (p) => Date.parse(`${p.day}T00:00:00Z`),
        (p) => p.valueCents,
      ),
      change: rangeReturn(points, from, today),
    };
  });
}
