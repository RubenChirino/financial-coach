import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { investFxRates } from "@/db/schema";
import { fetchECBRates, type RateMap } from "@/lib/currency/ecb";

/**
 * GET /api/exchange-rate              → { rates, date, source }
 * GET /api/exchange-rate?from=EUR&to=USD → also { from, to, rate }
 *
 * The European Central Bank's free daily reference rates, as "units of each
 * currency per one EUR" (cross rates go through EUR). No API key required;
 * published once per business day around 16:00 CET. When the ECB can't be
 * reached (offline, a local-first install), the latest rates already stored
 * for the investments and accounts are served instead.
 *
 * Response is cached for 1 hour via Cache-Control so repeated client calls
 * don't hammer the ECB endpoint.
 */
export const revalidate = 3600; // 1 hour ISR cache

/** The latest stored EUR-based rate for every currency we have one for. */
async function storedRates(): Promise<RateMap> {
  const latest = db
    .select({ quote: investFxRates.quote, day: sql<string>`max(${investFxRates.day})`.as("day") })
    .from(investFxRates)
    .where(eq(investFxRates.base, "EUR"))
    .groupBy(investFxRates.quote)
    .as("latest");
  const rows = await db
    .select({ quote: investFxRates.quote, rate: investFxRates.rate })
    .from(investFxRates)
    .innerJoin(
      latest,
      and(eq(latest.quote, investFxRates.quote), eq(latest.day, investFxRates.day)),
    )
    .where(eq(investFxRates.base, "EUR"));
  const rates: RateMap = { EUR: 1 };
  for (const r of rows) rates[r.quote] = r.rate;
  return rates;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const from = (searchParams.get("from") ?? "EUR").toUpperCase();
  const to = (searchParams.get("to") ?? "USD").toUpperCase();

  let rates: RateMap;
  let source = "ECB";
  try {
    rates = await fetchECBRates();
  } catch (err) {
    console.error("Exchange rate fetch failed:", err);
    rates = await storedRates().catch(() => ({ EUR: 1 }));
    source = "stored";
    if (Object.keys(rates).length <= 1) {
      return NextResponse.json({ error: "Failed to fetch exchange rate" }, { status: 502 });
    }
  }

  // ECB publishes rates as "1 EUR = X foreign": from→EUR→to.
  const rate = (rates[to] ?? 1) / (rates[from] ?? 1);

  return NextResponse.json(
    { from, to, rate, rates, source, date: new Date().toISOString().slice(0, 10) },
    {
      headers: {
        "Cache-Control":
          source === "ECB" ? "public, s-maxage=3600, stale-while-revalidate=86400" : "no-store",
      },
    },
  );
}
