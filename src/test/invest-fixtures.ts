import type { CandidateSource } from "@/lib/investments/analysis/candidates";
import type { UniverseItem } from "@/lib/investments/baseline";
import type { SeriesStats } from "@/lib/investments/stats";

/** Synthetic instruments for the analysis unit tests. Not market data. */

let seq = 0;

export function stats(y1: number, vol: number, observations = 300): SeriesStats {
  return {
    asOf: "2026-11-19",
    observations,
    returns: { m1: 0.01, m3: 0.02, m6: 0.04, y1, ytd: 0.05, y3: 0.07, y5: null },
    vol21: vol,
    vol63: vol,
    vol252: vol,
    volRatio: 1,
    maxDrawdown: -0.2,
    drawdown52w: -0.03,
    sma50: 100,
    sma200: 95,
    sma200Gap: 0.05,
    zLast: 0.1,
  };
}

export function source(
  over: Partial<CandidateSource> & Pick<UniverseItem, "symbol">,
): CandidateSource {
  seq += 1;
  return {
    listingId: seq,
    securityId: seq,
    name: `${over.symbol} fund`,
    vehicle: "etf",
    sleeve: "core_equity",
    exposureKey: "eq_global",
    distribution: "acc",
    terBps: 20,
    hedgedTo: null,
    quoteCurrency: "EUR",
    fundSizeMEur: null,
    blocked: null,
    held: false,
    stats: stats(0.12, 0.14),
    beta: 1,
    ...over,
  };
}

/** A universe with two funds per core sleeve and three satellites. */
export function universe() {
  const items = {
    wrld: source({ symbol: "WRLD.XETRA", terBps: 20 }),
    wrl2: source({ symbol: "WRL2.XETRA", terBps: 22 }),
    hedged: source({ symbol: "HDGD.XETRA", terBps: 5, hedgedTo: "EUR" }),
    bond: source({
      symbol: "BOND.XETRA",
      sleeve: "fixed_income",
      exposureKey: "bond_global_agg_eur_h",
      hedgedTo: "EUR",
      terBps: 10,
    }),
    bond2: source({
      symbol: "BND2.XETRA",
      sleeve: "fixed_income",
      exposureKey: "bond_global_agg_eur_h",
      hedgedTo: "EUR",
      terBps: 12,
    }),
    gold: source({
      symbol: "GOLD.XETRA",
      vehicle: "etc",
      sleeve: "real_assets",
      exposureKey: "gold",
      distribution: null,
      terBps: 12,
    }),
    tech: source({
      symbol: "TECH.XETRA",
      sleeve: "satellite",
      exposureKey: "eq_us_tech",
      terBps: 35,
      stats: stats(0.3, 0.2),
    }),
    asml: source({
      symbol: "ASML.AS",
      vehicle: "stock",
      sleeve: "satellite",
      exposureKey: "single_stock",
      distribution: null,
      terBps: null,
      stats: stats(0.4, 0.32),
    }),
    young: source({
      symbol: "NEWC.AS",
      vehicle: "stock",
      sleeve: "satellite",
      exposureKey: "single_stock",
      distribution: null,
      terBps: null,
      stats: stats(0.9, 0.3, 120),
    }),
  };
  return { items, list: Object.values(items) };
}
