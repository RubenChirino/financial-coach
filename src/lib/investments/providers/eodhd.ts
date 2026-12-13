import "server-only";

import { z } from "zod";
import { isDay } from "../exchanges";
import { normalizeSymbol } from "../symbols";
import { errorForStatus, fetchText, ProviderError } from "./http";
import {
  type DailyBar,
  type DividendEvent,
  type IntradayBar,
  type IntradayInterval,
  type MarketDataProvider,
  type ProviderUsage,
  QUOTES_PER_REQUEST,
  type Quote,
  type SplitEvent,
  type SymbolMatch,
} from "./market-data";
import { Throttle, withRetry } from "./throttle";

/**
 * EODHD (eodhd.com) with the user's API key. Facts this relies on, checked
 * against the API on 2026-11-28:
 *  - `/eod` `close` is raw as traded; `adjusted_close` is split- and
 *    dividend-adjusted backwards, so it is ignored (adjusted series are
 *    computed in code from raw closes plus splits and dividends);
 *  - `/div` gives `unadjustedValue`, the amount actually paid per unit;
 *  - `/splits` gives "new/old" ratios such as "4.000000/1.000000";
 *  - `/real-time` answers one object for one symbol and an array with `s=`;
 *  - the per-minute limit is 1200 requests; a spent daily quota answers 402.
 * Checked against the docs on 2026-12-12 (api-limits, user-api, pricing):
 *  - `/user` costs nothing and reports `apiRequests` (calls spent on
 *    `apiRequestsDate`), `dailyRateLimit` and `extraLimit`, each of them
 *    optional; the counter resets at midnight GMT;
 *  - a request refused with 402 is not charged (checked on 2026-12-13);
 *  - EOD, splits and dividends cost 1 call each, a real-time quote 1 per
 *    symbol, search 1, intraday 5;
 *  - Free: 20 calls a day (20 a minute); every paid plan: 100,000 a day;
 *  - bulk last-day costs 100 calls per exchange, so per-listing calls are
 *    cheaper for a universe of a few hundred listings, and bulk isn't used.
 * The key travels only in the `api_token` query parameter and is redacted
 * from every error.
 */

const BASE_URL = "https://eodhd.com/api";
/** ~6 requests a second at most: far under the 1200/minute limit. */
const MIN_INTERVAL_MS = 170;

const num = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: "not a number" });
    return z.NEVER;
  }
  return n;
});
const optNum = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => {
    if (v === null || v === undefined) return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  });
const day = z.string().refine(isDay, "not a YYYY-MM-DD day");

const EodRow = z.object({
  date: day,
  open: optNum,
  high: optNum,
  low: optNum,
  close: num,
  volume: optNum,
});

const IntradayRow = z.object({
  timestamp: num,
  open: num,
  high: num,
  low: num,
  close: num,
  volume: optNum,
});

const QuoteRow = z.object({
  code: z.string(),
  timestamp: optNum,
  close: optNum,
  previousClose: optNum,
});

const SplitRow = z.object({ date: day, split: z.string() });

const DividendRow = z.object({
  date: day,
  value: optNum,
  unadjustedValue: optNum,
  currency: z.string().nullable().optional(),
  paymentDate: z.string().nullable().optional(),
});

/** A counter that is missing, blank or negative is unknown, not zero. */
const counter = z
  .union([z.number(), z.string().trim().min(1).transform(Number)])
  .pipe(z.number().min(0))
  .nullable()
  .catch(null);

const UserRow = z.object({
  apiRequests: counter,
  apiRequestsDate: z.string().nullable().optional(),
  dailyRateLimit: optNum,
  extraLimit: optNum,
});

const SearchRow = z.object({
  Code: z.string(),
  Exchange: z.string(),
  Name: z.string(),
  Type: z.string().nullable().optional(),
  Country: z.string().nullable().optional(),
  Currency: z.string().nullable().optional(),
  ISIN: z.string().nullable().optional(),
});

/** Parses each row on its own: one malformed row is dropped, not the whole answer. */
function parseRows<T>(schema: z.ZodType<T>, body: unknown, what: string): T[] {
  if (!Array.isArray(body)) {
    throw new ProviderError("bad_response", `EODHD ${what}: expected a list`);
  }
  const rows: T[] = [];
  for (const raw of body) {
    const parsed = schema.safeParse(raw);
    if (parsed.success) rows.push(parsed.data);
  }
  return rows;
}

function pathSymbol(symbol: string): string {
  const normalized = normalizeSymbol(symbol);
  if (!normalized) throw new ProviderError("blocked", "invalid symbol");
  return encodeURIComponent(normalized);
}

export function parseSplitRatio(ratio: string): { numerator: number; denominator: number } | null {
  const m = /^\s*([0-9]*\.?[0-9]+)\s*\/\s*([0-9]*\.?[0-9]+)\s*$/.exec(ratio);
  if (!m) return null;
  const numerator = Number(m[1]);
  const denominator = Number(m[2]);
  if (!(numerator > 0) || !(denominator > 0) || numerator === denominator) return null;
  return { numerator, denominator };
}

/** One throttle per process: every EODHD call shares the same spacing. */
const sharedThrottle = new Throttle(MIN_INTERVAL_MS);

export interface EodhdOptions {
  fetchImpl?: typeof fetch;
  throttle?: Throttle;
}

export class EodhdProvider implements MarketDataProvider {
  readonly id = "eodhd";
  /** An installation has one EODHD key (`EODHD_API_KEY`), so one account. */
  readonly account = "eodhd";
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly throttle: Throttle;

  constructor(
    private readonly apiKey: string,
    options: EodhdOptions = {},
  ) {
    if (!apiKey.trim()) throw new ProviderError("not_configured", "EODHD_API_KEY is not set");
    this.fetchImpl = options.fetchImpl;
    this.throttle = options.throttle ?? sharedThrottle;
  }

  private async get(path: string, params: Record<string, string> = {}): Promise<unknown> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("fmt", "json");
    url.searchParams.set("api_token", this.apiKey);

    return withRetry(async () => {
      await this.throttle.take();
      const res = await fetchText(url.toString(), {
        fetchImpl: this.fetchImpl,
        accept: "application/json",
        secrets: [this.apiKey],
      });
      const err = errorForStatus("EODHD", res.status, res.headers.get("retry-after"));
      if (err) {
        if (err.retryAfterMs) this.throttle.backoff(err.retryAfterMs);
        throw err;
      }
      try {
        return JSON.parse(res.text) as unknown;
      } catch {
        throw new ProviderError("bad_response", "EODHD answered with something other than JSON");
      }
    });
  }

  async usage(): Promise<ProviderUsage | null> {
    const parsed = UserRow.safeParse(await this.get("/user"));
    if (!parsed.success || parsed.data.dailyRateLimit === null) return null;
    const r = parsed.data;
    return {
      used: r.apiRequests === null ? null : Math.round(r.apiRequests),
      dailyLimit: Math.max(0, Math.round(r.dailyRateLimit ?? 0)),
      extra: Math.max(0, Math.round(r.extraLimit ?? 0)),
      day: r.apiRequestsDate && isDay(r.apiRequestsDate) ? r.apiRequestsDate : null,
    };
  }

  async dailyBars(symbol: string, fromDay: string, toDay?: string): Promise<DailyBar[]> {
    const params: Record<string, string> = { period: "d", order: "a", from: fromDay };
    if (toDay) params.to = toDay;
    const body = await this.get(`/eod/${pathSymbol(symbol)}`, params);
    return parseRows(EodRow, body, "eod")
      .map((r) => ({
        day: r.date,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume === null ? null : Math.round(r.volume),
      }))
      .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  }

  async intraday(
    symbol: string,
    interval: IntradayInterval,
    fromMs: number,
    toMs: number,
  ): Promise<IntradayBar[]> {
    const body = await this.get(`/intraday/${pathSymbol(symbol)}`, {
      interval,
      from: String(Math.floor(fromMs / 1000)),
      to: String(Math.ceil(toMs / 1000)),
    });
    return parseRows(IntradayRow, body, "intraday")
      .map((r) => ({
        at: r.timestamp * 1000,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
      }))
      .sort((a, b) => a.at - b.at);
  }

  async quotes(symbols: readonly string[]): Promise<Map<string, Quote>> {
    const out = new Map<string, Quote>();
    const clean = [...new Set(symbols.map((s) => normalizeSymbol(s)).filter((s) => s !== null))];
    for (let i = 0; i < clean.length; i += QUOTES_PER_REQUEST) {
      const batch = clean.slice(i, i + QUOTES_PER_REQUEST);
      const [first, ...rest] = batch;
      if (!first) continue;
      const params: Record<string, string> = rest.length > 0 ? { s: rest.join(",") } : {};
      const body = await this.get(`/real-time/${encodeURIComponent(first)}`, params);
      const rows = parseRows(QuoteRow, Array.isArray(body) ? body : [body], "real-time");
      for (const r of rows) {
        const symbol = normalizeSymbol(r.code);
        if (!symbol || r.close === null || r.close <= 0 || r.timestamp === null) continue;
        out.set(symbol, {
          symbol,
          price: r.close,
          at: r.timestamp * 1000,
          previousClose: r.previousClose !== null && r.previousClose > 0 ? r.previousClose : null,
        });
      }
    }
    return out;
  }

  async splits(symbol: string, fromDay?: string): Promise<SplitEvent[]> {
    const body = await this.get(`/splits/${pathSymbol(symbol)}`, fromDay ? { from: fromDay } : {});
    const out: SplitEvent[] = [];
    for (const r of parseRows(SplitRow, body, "splits")) {
      const ratio = parseSplitRatio(r.split);
      if (ratio) out.push({ exDate: r.date, ...ratio });
    }
    return out.sort((a, b) => (a.exDate < b.exDate ? -1 : 1));
  }

  async dividends(symbol: string, fromDay?: string): Promise<DividendEvent[]> {
    const body = await this.get(`/div/${pathSymbol(symbol)}`, fromDay ? { from: fromDay } : {});
    const out: DividendEvent[] = [];
    for (const r of parseRows(DividendRow, body, "div")) {
      const amount = r.unadjustedValue ?? r.value;
      if (amount === null || !(amount > 0)) continue;
      out.push({
        exDate: r.date,
        amountPerUnit: amount,
        currency: r.currency && /^[A-Za-z]{3}$/.test(r.currency) ? r.currency : null,
        payDate: r.paymentDate && isDay(r.paymentDate) ? r.paymentDate : null,
      });
    }
    return out.sort((a, b) => (a.exDate < b.exDate ? -1 : 1));
  }

  async search(query: string): Promise<SymbolMatch[]> {
    const q = query.trim();
    if (q.length < 2 || q.length > 40 || !/^[\p{L}\p{N} .&'-]+$/u.test(q)) return [];
    const body = await this.get(`/search/${encodeURIComponent(q)}`, { limit: "15" });
    const out: SymbolMatch[] = [];
    for (const r of parseRows(SearchRow, body, "search")) {
      const symbol = normalizeSymbol(`${r.Code}.${r.Exchange}`);
      if (!symbol) continue;
      out.push({
        symbol,
        code: r.Code.toUpperCase(),
        exchange: r.Exchange.toUpperCase(),
        name: r.Name.slice(0, 200),
        type: r.Type ?? "",
        country: r.Country ?? null,
        currency: r.Currency ?? null,
        isin: r.ISIN ? r.ISIN.toUpperCase() : null,
      });
    }
    return out;
  }
}
