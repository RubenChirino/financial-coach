import type { DividendRow, RealizedGroup } from "./portfolio";

export interface MonthBar {
  /** `YYYY-MM`. */
  key: string;
  /** Two values a month, as the chart stacks them. */
  values: [number, number];
}

/**
 * Realized gains a month, oldest first, split into what was gained and what
 * was lost so the chart can hang losses below the line. Months with no sell
 * in between are filled with zeros, so the gaps show. Client-safe and pure.
 */
export function realizedByMonth(groups: readonly RealizedGroup[]): MonthBar[] {
  const by = new Map(groups.map((g) => [g.key, g.realizedCents]));
  return monthsBetween([...by.keys()]).map((key) => {
    const v = by.get(key) ?? 0;
    return { key, values: [Math.max(0, v), Math.min(0, v)] };
  });
}

/**
 * Dividends a month, oldest first: what arrived, and what was withheld on top.
 * Months in `timeZone`, the one the payment list shows its days in: a payment
 * recorded on March 1 east of UTC is stored on February 28 in UTC.
 */
export function dividendsByMonth(rows: readonly DividendRow[], timeZone?: string): MonthBar[] {
  const month = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" });
  const by = new Map<string, [number, number]>();
  for (const d of rows) {
    const key = month.format(d.paidAt);
    const sum = by.get(key) ?? [0, 0];
    sum[0] += d.netCents;
    sum[1] += d.withholdingCents;
    by.set(key, sum);
  }
  return monthsBetween([...by.keys()]).map((key) => ({ key, values: by.get(key) ?? [0, 0] }));
}

/** Every `YYYY-MM` from the earliest to the latest of `keys`; at most the last 36. */
function monthsBetween(keys: readonly string[], max = 36): string[] {
  if (keys.length === 0) return [];
  const sorted = [...keys].sort();
  const [fy, fm] = (sorted[0] as string).split("-").map(Number) as [number, number];
  const [ly, lm] = (sorted[sorted.length - 1] as string).split("-").map(Number) as [number, number];
  const out: string[] = [];
  // Months since year 0, so stepping is one addition.
  for (let n = fy * 12 + fm - 1; n <= ly * 12 + lm - 1; n++) {
    out.push(`${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`);
  }
  return out.slice(-max);
}
