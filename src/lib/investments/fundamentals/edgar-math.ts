import { addDays } from "../exchanges";
import type { Fundamentals } from "./types";

/**
 * Trailing figures from SEC XBRL facts (the `companyconcept` API's
 * `units.USD[]` rows). Pure.
 *
 * Filings report fiscal years and year-to-date quarters, rarely a plain
 * fourth quarter, so twelve trailing months are built the standard way: the
 * latest annual figure, plus this year's year-to-date, minus the same span a
 * year earlier. Restated rows are deduplicated by keeping the latest filing.
 */

export interface XbrlFact {
  start?: string;
  end: string;
  val: number;
  form?: string;
  filed?: string;
}

const FORMS = /^(10-K|10-Q|10-KT|10-QT)(\/A)?$/;
/** Days of slack when matching periods ("about a year earlier"). */
const SLACK = 15;

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

const near = (a: string, b: string, slack = SLACK) => Math.abs(daysBetween(a, b)) <= slack;

interface Span {
  start: string;
  end: string;
  val: number;
  days: number;
}

/** Duration facts from 10-K/10-Q filings, one per span, the latest filing winning. */
export function durations(facts: readonly XbrlFact[]): Span[] {
  const bySpan = new Map<string, XbrlFact>();
  for (const f of facts) {
    if (!f.start || !Number.isFinite(f.val) || (f.form && !FORMS.test(f.form))) continue;
    const key = `${f.start}/${f.end}`;
    const prev = bySpan.get(key);
    if (!prev || (f.filed ?? "") > (prev.filed ?? "")) bySpan.set(key, f);
  }
  return [...bySpan.values()]
    .map((f) => ({
      start: f.start as string,
      end: f.end,
      val: f.val,
      days: daysBetween(f.start as string, f.end),
    }))
    .sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : a.days - b.days));
}

const isAnnual = (s: Span) => s.days >= 350 && s.days <= 380;

/** Twelve months ending about `end`, or null when the filings can't build them. */
export function ttmEnding(spans: readonly Span[], end: string): number | null {
  const direct = spans.find((s) => isAnnual(s) && near(s.end, end));
  if (direct) return direct.val;
  const annual = spans.filter((s) => isAnnual(s) && s.end < end).at(-1);
  if (!annual) return null;
  const ytd = spans.find(
    (s) =>
      !isAnnual(s) && s.days >= 80 && near(s.end, end) && near(s.start, addDays(annual.end, 1)),
  );
  if (!ytd) return null;
  const prior = spans.find(
    (s) =>
      near(s.end, addDays(ytd.end, -365)) && Math.abs(s.days - ytd.days) <= SLACK && !isAnnual(s),
  );
  if (!prior) return null;
  return annual.val + ytd.val - prior.val;
}

/** The latest end twelve trailing months can be built for. */
export function latestTtmEnd(spans: readonly Span[]): string | null {
  const ends = [...new Set(spans.map((s) => s.end))].sort().reverse();
  for (const end of ends) if (ttmEnding(spans, end) !== null) return end;
  return null;
}

/** The instant value on `day`, else the latest before it (balance sheet items). */
export function instantAt(facts: readonly XbrlFact[], day: string): number | null {
  let best: XbrlFact | null = null;
  for (const f of facts) {
    if (f.start || !Number.isFinite(f.val) || f.end > day || (f.form && !FORMS.test(f.form)))
      continue;
    if (!best || f.end > best.end || (f.end === best.end && (f.filed ?? "") > (best.filed ?? "")))
      best = f;
  }
  // A balance sheet older than about half a year says little about today's.
  return best && daysBetween(best.end, day) <= 200 ? best.val : null;
}

export interface ConceptFacts {
  revenue: XbrlFact[];
  netIncome: XbrlFact[];
  eps: XbrlFact[];
  equity: XbrlFact[];
  debt: XbrlFact[];
}

const ratio = (a: number | null, b: number | null) =>
  a === null || b === null || b === 0 ? null : a / b;

export function deriveFundamentals(c: ConceptFacts): Fundamentals | null {
  const revenue = durations(c.revenue);
  const income = durations(c.netIncome);
  const end = latestTtmEnd(income) ?? latestTtmEnd(revenue);
  if (!end) return null;
  const revenueTtm = ttmEnding(revenue, end);
  const revenuePrev = ttmEnding(revenue, addDays(end, -365));
  const netIncomeTtm = ttmEnding(income, end);
  const equity = instantAt(c.equity, end);
  const debt = instantAt(c.debt, end);
  return {
    asOf: end,
    currency: "USD",
    revenueTtm,
    netIncomeTtm,
    epsTtm: ttmEnding(durations(c.eps), end),
    revenueGrowth:
      revenueTtm !== null && revenuePrev !== null && revenuePrev > 0
        ? revenueTtm / revenuePrev - 1
        : null,
    netMargin: revenueTtm !== null && revenueTtm > 0 ? ratio(netIncomeTtm, revenueTtm) : null,
    // Negative equity makes both ratios meaningless.
    roe: equity !== null && equity > 0 ? ratio(netIncomeTtm, equity) : null,
    debtToEquity: equity !== null && equity > 0 ? ratio(debt, equity) : null,
  };
}
