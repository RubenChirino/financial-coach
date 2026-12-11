/**
 * The /transactions URL: reading its filters and writing links that keep
 * them. Plain functions, so the page (server) and its islands agree.
 */

export interface TransactionQuery {
  /** Only rows the categorizer was unsure about. */
  review: boolean;
  q: string;
  accountId?: number;
  /** Days picked on the calendar, "YYYY-MM-DD" (UTC), sorted. */
  dates: string[];
  /** The calendar's year, when it isn't the latest one. */
  heatmapYear?: number;
}

/** Most days one listing can be narrowed to. */
export const MAX_DATES = 31;
/** Longest search term, on every page of a listing. */
export const MAX_SEARCH = 200;

type Param = string | string[] | undefined;
const first = (v: Param): string => (Array.isArray(v) ? v[0] : v) ?? "";

/** "YYYY-MM-DD", and a day that exists: not February 30. */
export function isCalendarDay(text: string): boolean {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : Number.NaN;
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(text);
}

/** Reads the page's search params, ignoring whatever isn't valid. */
export function parseTransactionQuery(sp: Readonly<Record<string, Param>>): TransactionQuery {
  const accountId = Number.parseInt(first(sp.accountId), 10);
  const year = Number.parseInt(first(sp.heatmapYear), 10);
  const dates = first(sp.dates)
    .split(",")
    .map((d) => d.trim())
    .filter(isCalendarDay);
  return {
    review: first(sp.review) === "1",
    q: first(sp.q).trim().slice(0, MAX_SEARCH),
    accountId: accountId > 0 ? accountId : undefined,
    dates: [...new Set(dates)].sort().slice(0, MAX_DATES),
    heatmapYear: year >= 1900 && year <= 2100 ? year : undefined,
  };
}

/** A link to the listing with these filters. Leave one out to clear it. */
export function transactionsHref(query: Partial<TransactionQuery>): string {
  const params = new URLSearchParams();
  if (query.review) params.set("review", "1");
  if (query.q) params.set("q", query.q);
  if (query.accountId) params.set("accountId", String(query.accountId));
  if (query.heatmapYear) params.set("heatmapYear", String(query.heatmapYear));
  if (query.dates?.length) params.set("dates", [...query.dates].sort().join(","));
  const search = params.toString();
  return search ? `/transactions?${search}` : "/transactions";
}

/** Adds the day, or takes it off when it was already picked. */
export function toggleDate(dates: readonly string[], day: string): string[] {
  if (dates.includes(day)) return dates.filter((d) => d !== day);
  return dates.length >= MAX_DATES ? [...dates] : [...dates, day].sort();
}
