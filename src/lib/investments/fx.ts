import "server-only";

import { and, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { investFxRates } from "@/db/schema";
import { ECB_CURRENCIES } from "@/lib/currency/codes";
import { ECB_DAILY_URL, parseECBDailyXml } from "@/lib/currency/ecb";
import { addDays } from "./exchanges";
import { errorForStatus, fetchText, ProviderError } from "./providers/http";

/**
 * FX for valuation and cost basis: ECB reference rates (keyless), stored per
 * day in invest_fx_rates. The ECB publishes EUR-based rates only, so a
 * USD→GBP rate is the cross via EUR. Weekends and TARGET holidays have no
 * rate: lookups take the latest one on or before the day asked for.
 */

export { ECB_CURRENCIES } from "@/lib/currency/codes";

const SDMX_BASE = "https://data-api.ecb.europa.eu/service/data/EXR";
/** History fetched the first time a currency is needed. */
const HISTORY_YEARS = 6;
/** A rate older than this (in days) before the day asked for is reported as stale. */
const STALE_DAYS = 7;
const UPSERT_CHUNK = 300;

export interface FxRow {
  quote: string;
  day: string;
  rate: number;
}

export interface FxRate {
  /** Units of `to` per one unit of `from`. */
  rate: number;
  /** Oldest publication day among the rates used. */
  day: string;
  stale: boolean;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/** Parses the SDMX `csvdata` answer (header row names the columns). */
export function parseEcbCsv(csv: string): FxRow[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = lines.shift();
  if (!header) return [];
  const cols = splitCsvLine(header);
  const iCcy = cols.indexOf("CURRENCY");
  const iDenom = cols.indexOf("CURRENCY_DENOM");
  const iDay = cols.indexOf("TIME_PERIOD");
  const iVal = cols.indexOf("OBS_VALUE");
  if (iCcy < 0 || iDay < 0 || iVal < 0) {
    throw new ProviderError("bad_response", "ECB answer is missing expected columns");
  }
  const rows: FxRow[] = [];
  for (const line of lines) {
    const f = splitCsvLine(line);
    const quote = f[iCcy] ?? "";
    const day = f[iDay] ?? "";
    const rate = Number(f[iVal]);
    if (iDenom >= 0 && f[iDenom] !== "EUR") continue;
    if (!/^[A-Z]{3}$/.test(quote) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (!Number.isFinite(rate) || rate <= 0) continue;
    rows.push({ quote, day, rate });
  }
  return rows;
}

function ecbCurrencies(currencies: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const c of currencies) {
    const code = c.toUpperCase();
    if (code !== "EUR" && ECB_CURRENCIES.has(code)) out.add(code);
  }
  return [...out].sort();
}

/** Daily EUR-based rates for `currencies` from `startDay` (inclusive). */
export async function fetchEcbHistory(
  currencies: readonly string[],
  startDay: string,
  fetchImpl?: typeof fetch,
): Promise<FxRow[]> {
  const list = ecbCurrencies(currencies);
  if (list.length === 0) return [];
  const url = `${SDMX_BASE}/D.${list.join("+")}.EUR.SP00.A?format=csvdata&detail=dataonly&startPeriod=${startDay}`;
  const res = await fetchText(url, { fetchImpl, accept: "text/csv" });
  // SDMX answers 404 when there are no observations in the window (e.g. today, a holiday).
  if (res.status === 404) return [];
  const err = errorForStatus("ECB", res.status, res.headers.get("retry-after"));
  if (err) throw err;
  return parseEcbCsv(res.text);
}

/** Today's rates from the daily XML: a fallback when the SDMX API is down. */
export async function fetchEcbLatest(fetchImpl?: typeof fetch): Promise<FxRow[]> {
  const res = await fetchText(ECB_DAILY_URL, { fetchImpl, accept: "application/xml" });
  const err = errorForStatus("ECB", res.status);
  if (err) throw err;
  const { day, rates } = parseECBDailyXml(res.text);
  if (!day) throw new ProviderError("bad_response", "ECB daily feed has no date");
  return Object.entries(rates)
    .filter(([quote]) => quote !== "EUR")
    .map(([quote, rate]) => ({ quote, day, rate }));
}

async function upsertRows(rows: readonly FxRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK).map((r) => ({
      base: "EUR",
      quote: r.quote,
      day: r.day,
      rate: r.rate,
      source: "ecb" as const,
    }));
    await db
      .insert(investFxRates)
      .values(chunk)
      .onConflictDoUpdate({
        target: [investFxRates.base, investFxRates.quote, investFxRates.day],
        set: { rate: sql`excluded.rate`, fetchedAt: sql`excluded.fetched_at` },
        setWhere: sql`${investFxRates.source} = 'ecb'`,
      });
  }
}

/**
 * Brings stored rates for `currencies` up to date: full history the first
 * time a currency is seen, then only the days since the last stored one.
 * Falls back to today's daily XML when the history API fails.
 */
/**
 * Ranges the ECB had nothing new for, and when they were asked. Before the
 * daily publication (around 16:00 CET), on weekends and on TARGET holidays,
 * every page view would otherwise ask again.
 */
const emptyRanges = new Map<string, number>();
const EMPTY_RETRY_MS = 30 * 60_000;

export async function syncFxRates(
  currencies: Iterable<string>,
  options: { fetchImpl?: typeof fetch; today?: string } = {},
): Promise<number> {
  const list = ecbCurrencies(currencies);
  if (list.length === 0) return 0;
  const today = options.today ?? new Date().toISOString().slice(0, 10);

  const last = await db
    .select({ quote: investFxRates.quote, day: sql<string>`max(${investFxRates.day})` })
    .from(investFxRates)
    .where(and(eq(investFxRates.base, "EUR"), inArray(investFxRates.quote, list)))
    .groupBy(investFxRates.quote);
  const lastByQuote = new Map(last.map((r) => [r.quote, r.day]));
  const firstNeeded = list
    .map((q) => {
      const d = lastByQuote.get(q);
      return d ? addDays(d, 1) : addDays(today, -365 * HISTORY_YEARS - 10);
    })
    .sort()[0];
  if (!firstNeeded || firstNeeded > today) return 0;
  const rangeKey = `${firstNeeded}:${list.join(",")}`;
  const emptyAt = emptyRanges.get(rangeKey);
  if (emptyAt !== undefined && Date.now() - emptyAt < EMPTY_RETRY_MS) return 0;

  let rows: FxRow[];
  try {
    rows = await fetchEcbHistory(list, firstNeeded, options.fetchImpl);
  } catch (err) {
    if (!(err instanceof ProviderError) || err.code === "blocked") throw err;
    rows = (await fetchEcbLatest(options.fetchImpl)).filter(
      (r) => list.includes(r.quote) && r.day >= firstNeeded,
    );
  }
  await upsertRows(rows);
  if (rows.length === 0) emptyRanges.set(rangeKey, Date.now());
  return rows.length;
}

/** In-memory rate table for one valuation pass: no query per conversion. */
export interface FxTable {
  rate(from: string, to: string, day: string): FxRate | null;
}

export function buildFxTable(rows: readonly FxRow[]): FxTable {
  const byQuote = new Map<string, { days: string[]; rates: number[] }>();
  const sorted = [...rows].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  for (const r of sorted) {
    let series = byQuote.get(r.quote);
    if (!series) {
      series = { days: [], rates: [] };
      byQuote.set(r.quote, series);
    }
    series.days.push(r.day);
    series.rates.push(r.rate);
  }

  function eurTo(ccy: string, day: string): { rate: number; day: string } | null {
    if (ccy === "EUR") return { rate: 1, day };
    const series = byQuote.get(ccy);
    if (!series) return null;
    let lo = 0;
    let hi = series.days.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((series.days[mid] ?? "") <= day) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (found < 0) return null;
    return { rate: series.rates[found] ?? 1, day: series.days[found] ?? day };
  }

  return {
    rate(from, to, day) {
      const f = from.toUpperCase();
      const t = to.toUpperCase();
      if (f === t) return { rate: 1, day, stale: false };
      const a = eurTo(f, day);
      const b = eurTo(t, day);
      if (!a || !b) return null;
      // biome-ignore lint/complexity/useMathMinMax: ISO day strings; Math.min would give NaN.
      const used = a.day < b.day ? a.day : b.day;
      return { rate: b.rate / a.rate, day: used, stale: used < addDays(day, -STALE_DAYS) };
    },
  };
}

/** Loads the rates needed to convert between `currencies` from `fromDay` on. */
export async function loadFxTable(
  currencies: Iterable<string>,
  fromDay?: string,
): Promise<FxTable> {
  const list = ecbCurrencies(currencies);
  if (list.length === 0) return buildFxTable([]);
  const inList = and(eq(investFxRates.base, "EUR"), inArray(investFxRates.quote, list));
  const columns = {
    quote: investFxRates.quote,
    day: investFxRates.day,
    rate: investFxRates.rate,
  };
  if (!fromDay) return buildFxTable(await db.select(columns).from(investFxRates).where(inList));
  // Plus each currency's last rate before the first day, however old: that
  // day has a rate on or before it whenever one is stored at all.
  const carryIn = db
    .select({ quote: investFxRates.quote, day: sql<string>`max(${investFxRates.day})`.as("last") })
    .from(investFxRates)
    .where(and(inList, lt(investFxRates.day, fromDay)))
    .groupBy(investFxRates.quote)
    .as("carry_in");
  const [before, since] = await Promise.all([
    db
      .select(columns)
      .from(investFxRates)
      .innerJoin(
        carryIn,
        and(eq(carryIn.quote, investFxRates.quote), eq(carryIn.day, investFxRates.day)),
      )
      .where(eq(investFxRates.base, "EUR")),
    db
      .select(columns)
      .from(investFxRates)
      .where(and(inList, gte(investFxRates.day, fromDay))),
  ]);
  return buildFxTable([...before, ...since]);
}

/** One conversion rate on a day, from stored rates only. */
export async function fxRate(from: string, to: string, day: string): Promise<FxRate | null> {
  const f = from.toUpperCase();
  const t = to.toUpperCase();
  if (f === t) return { rate: 1, day, stale: false };
  const rows: FxRow[] = [];
  for (const ccy of ecbCurrencies([f, t])) {
    const [row] = await db
      .select({ quote: investFxRates.quote, day: investFxRates.day, rate: investFxRates.rate })
      .from(investFxRates)
      .where(
        and(
          eq(investFxRates.base, "EUR"),
          eq(investFxRates.quote, ccy),
          lte(investFxRates.day, day),
        ),
      )
      .orderBy(sql`${investFxRates.day} desc`)
      .limit(1);
    if (row) rows.push(row);
  }
  return buildFxTable(rows).rate(f, t, day);
}
