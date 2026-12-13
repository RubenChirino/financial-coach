import "server-only";

import { errorForStatus, fetchText, ProviderError } from "../providers/http";
import type { ConceptFacts, XbrlFact } from "./edgar-math";

/**
 * SEC EDGAR, keyless. Facts checked against sec.gov on 2026-12-12:
 *  - `https://www.sec.gov/files/company_tickers.json` maps tickers to CIKs
 *    (`{"0":{"cik_str":320193,"ticker":"AAPL","title":"Apple Inc."},…}`);
 *  - `https://data.sec.gov/api/xbrl/companyconcept/CIK##########/us-gaap/<Tag>.json`
 *    gives one concept's facts, per unit, for a 10-digit zero-padded CIK;
 *  - at most 10 requests a second, with a User-Agent that names the client
 *    and a contact (here `SEC_USER_AGENT`, which the user sets).
 * Companies filing IFRS (20-F) have no us-gaap concepts and get none.
 */

const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
/** The contact in `SEC_USER_AGENT` is for the SEC: no redirect takes it to another host. */
const SEC_HOSTS: readonly string[] = ["www.sec.gov", "data.sec.gov"];
const CONCEPT_BASE = "https://data.sec.gov/api/xbrl/companyconcept";
/** About 4 requests a second: well under the SEC's 10. */
const MIN_INTERVAL_MS = 250;

/** Tags tried in order; the first with recent data wins. */
export const CONCEPTS: Readonly<
  Record<keyof ConceptFacts, { tags: readonly string[]; unit: string }>
> = {
  revenue: {
    tags: [
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "Revenues",
      "RevenuesNetOfInterestExpense",
      "SalesRevenueNet",
    ],
    unit: "USD",
  },
  netIncome: { tags: ["NetIncomeLoss"], unit: "USD" },
  eps: { tags: ["EarningsPerShareDiluted"], unit: "USD/shares" },
  equity: { tags: ["StockholdersEquity"], unit: "USD" },
  debt: { tags: ["LongTermDebt", "LongTermDebtNoncurrent"], unit: "USD" },
};

/** Concept data older than this (days before today) is skipped for the next tag. */
const RECENT_DAYS = 400;

let nextSlot = 0;
/** Waits for the next free slot, taken before waiting so concurrent callers get one each. */
async function pace(): Promise<void> {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_INTERVAL_MS;
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
}

interface EdgarOptions {
  userAgent: string;
  fetchImpl?: typeof fetch;
}

/** Null for a 404: the company doesn't report that concept. */
async function getJson(
  url: string,
  opts: EdgarOptions,
  maxBytes?: number,
): Promise<unknown | null> {
  await pace();
  const res = await fetchText(url, {
    fetchImpl: opts.fetchImpl,
    accept: "application/json",
    userAgent: opts.userAgent,
    allowedHosts: SEC_HOSTS,
    maxBytes,
  });
  if (res.status === 404) return null;
  const err = errorForStatus("SEC EDGAR", res.status, res.headers.get("retry-after"));
  if (err) throw err;
  try {
    return JSON.parse(res.text) as unknown;
  } catch {
    throw new ProviderError("bad_response", "SEC EDGAR answered with something other than JSON");
  }
}

/** Ticker → CIK, from the SEC's mapping file. */
export function parseTickers(body: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (typeof body !== "object" || body === null) return out;
  for (const row of Object.values(body as Record<string, unknown>)) {
    if (typeof row !== "object" || row === null) continue;
    const { cik_str: cik, ticker } = row as { cik_str?: unknown; ticker?: unknown };
    if (typeof ticker === "string" && typeof cik === "number" && Number.isInteger(cik) && cik > 0) {
      out.set(ticker.toUpperCase(), cik);
    }
  }
  return out;
}

/** Throws without any ticker: an empty map would read as "no company files with the SEC". */
export async function fetchTickers(opts: EdgarOptions): Promise<Map<string, number>> {
  const tickers = parseTickers(await getJson(TICKERS_URL, opts));
  if (tickers.size === 0) {
    throw new ProviderError("bad_response", "SEC EDGAR sent no ticker list");
  }
  return tickers;
}

/** Rows of one unit from a `companyconcept` answer. */
export function parseConcept(body: unknown, unit: string): XbrlFact[] {
  if (typeof body !== "object" || body === null) return [];
  const units = (body as { units?: Record<string, unknown> }).units;
  const rows = units && Array.isArray(units[unit]) ? (units[unit] as unknown[]) : [];
  const out: XbrlFact[] = [];
  for (const r of rows) {
    if (typeof r !== "object" || r === null) continue;
    const f = r as Record<string, unknown>;
    if (typeof f.end !== "string" || typeof f.val !== "number") continue;
    out.push({
      start: typeof f.start === "string" ? f.start : undefined,
      end: f.end,
      val: f.val,
      form: typeof f.form === "string" ? f.form : undefined,
      filed: typeof f.filed === "string" ? f.filed : undefined,
    });
  }
  return out;
}

const cikPath = (cik: number) => `CIK${String(cik).padStart(10, "0")}`;

/** The facts of every concept for one company: the first tag with recent data per concept. */
export async function fetchConceptFacts(
  cik: number,
  today: string,
  opts: EdgarOptions,
): Promise<ConceptFacts> {
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - RECENT_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const out = { revenue: [], netIncome: [], eps: [], equity: [], debt: [] } as ConceptFacts;
  for (const [key, def] of Object.entries(CONCEPTS) as [
    keyof ConceptFacts,
    (typeof CONCEPTS)[keyof ConceptFacts],
  ][]) {
    for (const tag of def.tags) {
      const body = await getJson(`${CONCEPT_BASE}/${cikPath(cik)}/us-gaap/${tag}.json`, opts);
      const facts = parseConcept(body, def.unit);
      if (facts.some((f) => f.end >= cutoff)) {
        out[key] = facts;
        break;
      }
    }
  }
  return out;
}
