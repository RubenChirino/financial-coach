import "server-only";

import { env } from "@/lib/env";
import { isMissingTable } from "../db-errors";
import { redact } from "../providers/http";
import { splitSymbol } from "../symbols";
import { fetchConceptFacts, fetchTickers } from "./edgar";
import { deriveFundamentals } from "./edgar-math";
import { EDGAR_SOURCE, loadFundamentals, saveFundamentals } from "./store";

/**
 * Refreshes US stocks' fundamentals from SEC EDGAR, each at most weekly.
 * Needs `SEC_USER_AGENT`; without it nothing is fetched. Only curated US
 * listings are looked up, so the requests reveal nothing about holdings.
 */

const MAX_AGE_MS = 7 * 86_400_000;
/**
 * Share classes whose filed EPS is per another class (Berkshire reports per
 * Class A share): their EPS would misprice the listed class, so it's dropped.
 */
const EPS_OF_ANOTHER_CLASS: ReadonlySet<string> = new Set(["BRK-B.US"]);

export interface FundamentalsTarget {
  securityId: number;
  symbol: string;
}

let tickers: Map<string, number> | null = null;

export async function refreshFundamentals(
  targets: readonly FundamentalsTarget[],
  now: number,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<{ fetched: number; failed: number }> {
  const userAgent = env().SEC_USER_AGENT?.trim();
  const result = { fetched: 0, failed: 0 };
  const us = targets.filter((t) => splitSymbol(t.symbol).exchange === "US");
  if (!userAgent || us.length === 0) return result;
  try {
    const stored = await loadFundamentals(us.map((t) => t.securityId));
    const due = us.filter((t) => {
      const s = stored.get(t.securityId);
      return !s || now - s.fetchedAt > MAX_AGE_MS;
    });
    if (due.length === 0) return result;
    tickers ??= await fetchTickers({ userAgent, fetchImpl: opts.fetchImpl });
    const today = new Date(now).toISOString().slice(0, 10);
    for (const t of due) {
      const cik = tickers.get(splitSymbol(t.symbol).code.toUpperCase());
      try {
        const facts = cik
          ? await fetchConceptFacts(cik, today, { userAgent, fetchImpl: opts.fetchImpl })
          : null;
        const derived = facts ? deriveFundamentals(facts) : null;
        const usable =
          derived && EPS_OF_ANOTHER_CLASS.has(t.symbol) ? { ...derived, epsTtm: null } : derived;
        await saveFundamentals(t.securityId, EDGAR_SOURCE, usable, now);
        result.fetched += 1;
      } catch (err) {
        if (isMissingTable(err)) throw err;
        result.failed += 1;
        console.warn(`[investments] fundamentals for ${t.symbol} failed:`, redact(String(err)));
      }
    }
  } catch (err) {
    if (isMissingTable(err)) return result;
    tickers = null;
    console.warn("[investments] fundamentals refresh failed:", redact(String(err)));
  }
  return result;
}
