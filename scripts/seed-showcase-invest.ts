/**
 * The showcase seed's investments ledger: three fictional brokers, a world
 * ETF bought every month, a US stock partly sold and paying a dividend, gold
 * held directly, one buy made on a robo-advisor recommendation and one
 * transfer between brokers, with synthetic daily prices and EUR/USD rates so
 * the value chart, day change and holding sheet have data. The ETF, stock and
 * broker names are made up.
 *
 * Called by scripts/seed-showcase.ts inside its transaction.
 */
import type { db as appDb } from "../src/db/client";
import type * as Schema from "../src/db/schema";

type Tx = Parameters<Parameters<typeof appDb.transaction>[0]>[0];

const DAY_MS = 86_400_000;
const U = 100_000_000;

interface Bar {
  day: string;
  close: number;
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const isWeekday = (t: number) => {
  const d = new Date(t).getUTCDay();
  return d !== 0 && d !== 6;
};

/** A seeded random walk over weekdays from `days` ago to today, ending near `end`. */
function walk(
  rand: () => number,
  today: number,
  days: number,
  start: number,
  end: number,
  vol: number,
): Bar[] {
  const out: Bar[] = [];
  const drift = Math.log(end / start) / days;
  let level = start;
  for (let i = days; i >= 0; i--) {
    const t = today - i * DAY_MS;
    level *= Math.exp(drift + vol * (rand() - 0.5));
    if (isWeekday(t)) out.push({ day: iso(t), close: Math.round(level * 100) / 100 });
  }
  return out;
}

/** The weekday bar on or before `daysAgo` days ago. */
function barAt(bars: readonly Bar[], today: number, daysAgo: number): Bar {
  const day = iso(today - daysAgo * DAY_MS);
  let found = bars[0] as Bar;
  for (const b of bars) if (b.day <= day) found = b;
  return found;
}

const at = (bar: Bar) => new Date(`${bar.day}T14:30:00Z`);

/**
 * The listing for a symbol, with its security. Both are shared by everyone on
 * the install, so one that is there is reused: from another person's seed, or
 * (gold, XAUUSD.FOREX) from the app's own catalog, which opening the Invest
 * page writes. Its quote is filled in only when it has none.
 */
async function ensureListing(
  db: Tx,
  schema: typeof Schema,
  security: typeof Schema.investSecurities.$inferInsert,
  listing: Omit<typeof Schema.investListings.$inferInsert, "securityId">,
  quote: Partial<typeof Schema.investListings.$inferInsert>,
): Promise<number> {
  const { investListings, investSecurities } = schema;
  const { eq } = await import("drizzle-orm");
  const [existing] = await db
    .select({ id: investListings.id, lastPrice: investListings.lastPrice })
    .from(investListings)
    .where(eq(investListings.symbol, listing.symbol));
  if (existing) {
    if (existing.lastPrice === null)
      await db.update(investListings).set(quote).where(eq(investListings.id, existing.id));
    return existing.id;
  }
  const [sec] = await db
    .insert(investSecurities)
    .values(security)
    .returning({ id: investSecurities.id });
  const [created] = await db
    .insert(investListings)
    .values({ ...listing, securityId: sec?.id as number, ...quote })
    .returning({ id: investListings.id });
  return created?.id as number;
}

export async function seedInvestments(
  db: Tx,
  schema: typeof Schema,
  opts: { userId: number; today: number; rand: () => number },
): Promise<{ transactions: number; bars: number }> {
  const {
    investAnalyses,
    investBrokers,
    investFxRates,
    investPriceBars,
    investRecommendations,
    investTransactions,
  } = schema;
  const { userId, today, rand } = opts;
  const span = 430;

  // ── Securities, listings, prices and FX ─────────────────────────────────
  let etfBars = walk(rand, today, span, 92, 118, 0.018);
  let stockBars = walk(rand, today, span, 38, 61, 0.05);
  let goldBars = walk(rand, today, span, 2_350, 2_950, 0.02);
  let eurUsd = walk(rand, today, span, 1.06, 1.12, 0.006);
  const prev = (bars: readonly Bar[]) => bars[bars.length - 2] as Bar;
  const last = (bars: readonly Bar[]) => bars[bars.length - 1] as Bar;
  const quote = (bars: readonly Bar[]) => ({
    status: "active" as const,
    lastPrice: last(bars).close,
    previousClose: prev(bars).close,
    lastPriceAt: new Date(),
    firstBarDay: (bars[0] as Bar).day,
  });
  const etf = await ensureListing(
    db,
    schema,
    {
      name: "Mundo Global Equity UCITS ETF",
      vehicle: "etf",
      domicile: "IE",
      isUcits: true,
      distribution: "acc",
      terBps: 19,
      tracks: "Global developed and emerging equity",
      exposureKey: "eq_global",
      sleeve: "core_equity",
      metadataSource: "seed",
    },
    {
      symbol: "MNDO.XETRA",
      exchange: "XETRA",
      quoteCurrency: "EUR",
      timezone: "Europe/Berlin",
      euRegulated: true,
    },
    quote(etfBars),
  );
  const stock = await ensureListing(
    db,
    schema,
    {
      name: "Nimbus Robotics Inc.",
      vehicle: "stock",
      domicile: "US",
      exposureKey: "eq_us",
      sleeve: "satellite",
      metadataSource: "seed",
    },
    {
      symbol: "NIMB.US",
      exchange: "US",
      quoteCurrency: "USD",
      timezone: "America/New_York",
      euRegulated: false,
    },
    quote(stockBars),
  );
  const gold = await ensureListing(
    db,
    schema,
    {
      name: "Gold (spot, troy ounce)",
      vehicle: "commodity",
      tracks: "Gold spot",
      exposureKey: "gold",
      sleeve: "real_assets",
      metadataSource: "seed",
    },
    { symbol: "XAUUSD.FOREX", exchange: "FOREX", quoteCurrency: "USD", timezone: "UTC" },
    quote(goldBars),
  );
  const barRows = (
    [
      [etf, etfBars],
      [stock, stockBars],
      [gold, goldBars],
    ] as const
  ).flatMap(([listingId, bars]) => bars.map((b) => ({ listingId, day: b.day, close: b.close })));
  for (let k = 0; k < barRows.length; k += 500)
    await db
      .insert(investPriceBars)
      .values(barRows.slice(k, k + 500))
      .onConflictDoNothing();
  const fxRows = eurUsd.map((b) => ({ base: "EUR", quote: "USD", day: b.day, rate: b.close }));
  for (let k = 0; k < fxRows.length; k += 500)
    await db
      .insert(investFxRates)
      .values(fxRows.slice(k, k + 500))
      .onConflictDoNothing();

  // Trade at the stored prices: days that were already there kept theirs,
  // except the impossible ones (`bad_bar`), which nothing reads.
  const { and, asc, eq, gte } = await import("drizzle-orm");
  const since = iso(today - span * DAY_MS);
  const storedBars = (listingId: number): Promise<Bar[]> =>
    db
      .select({ day: investPriceBars.day, close: investPriceBars.close })
      .from(investPriceBars)
      .where(
        and(
          eq(investPriceBars.listingId, listingId),
          eq(investPriceBars.badBar, false),
          gte(investPriceBars.day, since),
        ),
      )
      .orderBy(asc(investPriceBars.day));
  etfBars = await storedBars(etf);
  stockBars = await storedBars(stock);
  goldBars = await storedBars(gold);
  eurUsd = await db
    .select({ day: investFxRates.day, close: investFxRates.rate })
    .from(investFxRates)
    .where(
      and(
        eq(investFxRates.base, "EUR"),
        eq(investFxRates.quote, "USD"),
        gte(investFxRates.day, since),
      ),
    )
    .orderBy(asc(investFxRates.day));

  // ── Brokers and the robo-advisor's recommendation ───────────────────────
  const [ola, faro, puerto] = await db
    .insert(investBrokers)
    .values([
      { userId, name: "Ola Broker", fractional: true },
      { userId, name: "Faro Invest", minOrderCents: 100 },
      { userId, name: "Puerto Metals", fractional: true },
    ])
    .returning({ id: investBrokers.id });
  const [analysis] = await db
    .insert(investAnalyses)
    .values({
      userId,
      kind: "full",
      trigger: "manual",
      status: "ok",
      finishedAt: new Date(today - 95 * DAY_MS),
    })
    .returning({ id: investAnalyses.id });
  const recBar = barAt(etfBars, today, 92);
  const [rec] = await db
    .insert(investRecommendations)
    .values({
      userId,
      analysisId: analysis?.id as number,
      tier: "moderate",
      listingId: etf,
      origin: "baseline",
      sleeve: "core_equity",
      weightBps: 6_000,
      targetCents: 120_000,
      orderCents: Math.round(10 * recBar.close * 100),
      orderUnitsE8: 10 * U,
      currency: "EUR",
      priceAtRec: recBar.close,
      fxAtRec: 1,
      status: "accepted",
      statusAt: at(recBar),
    })
    .returning({ id: investRecommendations.id });

  // ── Transactions ────────────────────────────────────────────────────────
  type Row = typeof investTransactions.$inferInsert;
  const rows: Row[] = [];
  const common = { userId, tz: "Europe/Madrid", currency: "EUR", ownership: "sole" as const };
  const usdToEur = (day: string) => 1 / barAt(eurUsd, Date.parse(`${day}T00:00:00Z`), 0).close;
  function trade(
    type: "buy" | "sell",
    listingId: number,
    brokerId: number,
    bar: Bar,
    units: number,
    currency: "EUR" | "USD",
    extra: Partial<Row> = {},
  ) {
    const fx = currency === "EUR" ? 1 : usdToEur(bar.day);
    rows.push({
      ...common,
      type,
      listingId,
      brokerId,
      executedAt: at(bar),
      unitsE8: Math.round(units * U),
      price: bar.close,
      priceCurrency: currency,
      priceSource: "daily",
      fxToHome: fx,
      grossCents: Math.round(units * bar.close * fx * 100),
      feesCents: currency === "EUR" ? 100 : 250,
      ...extra,
    });
  }

  // The ETF: an opening buy, then three units every month.
  trade("buy", etf, ola?.id as number, barAt(etfBars, today, 420), 30, "EUR");
  for (let m = 13; m >= 1; m--) {
    trade("buy", etf, ola?.id as number, barAt(etfBars, today, m * 30), 3, "EUR", {
      feesCents: 0,
    });
  }
  trade("buy", etf, ola?.id as number, recBar, 10, "EUR", {
    source: "recommendation",
    recommendationId: rec?.id as number,
  });
  // The stock: bought, partly sold at a gain, and a dividend on what was left.
  trade("buy", stock, faro?.id as number, barAt(stockBars, today, 330), 20, "USD");
  trade("sell", stock, faro?.id as number, barAt(stockBars, today, 180), 8, "USD", {
    closeReason: "manual",
  });
  const divBar = barAt(stockBars, today, 120);
  const divGross = Math.round(12 * 0.4 * usdToEur(divBar.day) * 100);
  rows.push({
    ...common,
    type: "dividend",
    listingId: stock,
    brokerId: faro?.id as number,
    executedAt: at(divBar),
    unitsE8: 12 * U,
    price: 0.4,
    priceCurrency: "USD",
    fxToHome: usdToEur(divBar.day),
    grossCents: divGross,
    withholdingCents: Math.round(divGross * 0.15),
  });
  // Gold, held directly.
  trade("buy", gold, puerto?.id as number, barAt(goldBars, today, 270), 1.5, "USD");

  const inserted = await db
    .insert(investTransactions)
    .values(rows)
    .returning({ id: investTransactions.id });

  // Five ETF units moved from Ola to Faro: two linked rows that realize nothing.
  const moveBar = barAt(etfBars, today, 60);
  const transfer = {
    ...common,
    listingId: etf,
    executedAt: at(moveBar),
    unitsE8: 5 * U,
    grossCents: 0,
    currency: "EUR",
  };
  const [out] = await db
    .insert(investTransactions)
    .values({ ...transfer, type: "transfer_out", brokerId: ola?.id as number })
    .returning({ id: investTransactions.id });
  const [inn] = await db
    .insert(investTransactions)
    .values({
      ...transfer,
      type: "transfer_in",
      brokerId: faro?.id as number,
      linkedTransactionId: out?.id as number,
    })
    .returning({ id: investTransactions.id });
  await db
    .update(investTransactions)
    .set({ linkedTransactionId: inn?.id as number })
    .where(eq(investTransactions.id, out?.id as number));

  return { transactions: inserted.length + 2, bars: barRows.length };
}
