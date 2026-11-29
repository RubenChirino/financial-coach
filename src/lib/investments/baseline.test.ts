import { describe, expect, it } from "vitest";
import { type BaselineOptions, buildBaseline, pickCore, type UniverseItem } from "./baseline";

let seq = 0;
function item(over: Partial<UniverseItem> & Pick<UniverseItem, "symbol">): UniverseItem {
  seq += 1;
  return {
    listingId: seq,
    securityId: seq,
    name: over.symbol,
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
    ...over,
  };
}

const ES: BaselineOptions = { home: "EUR", jurisdiction: "ES" };

const universe = [
  item({ symbol: "VWCE.XETRA", terBps: null }),
  item({ symbol: "VWRL.AS", terBps: null, distribution: "dist" }),
  item({ symbol: "SPYI.XETRA", terBps: 17 }),
  item({ symbol: "IUSQ.XETRA", terBps: 20 }),
  item({ symbol: "CHEAP.US", terBps: 3, blocked: "us_fund" }),
  item({ symbol: "HEDGED.XETRA", terBps: 5, hedgedTo: "EUR" }),
  item({
    symbol: "EUNA.XETRA",
    sleeve: "fixed_income",
    exposureKey: "bond_global_agg_eur_h",
    terBps: 10,
    hedgedTo: "EUR",
  }),
  item({
    symbol: "VAGF.XETRA",
    sleeve: "fixed_income",
    exposureKey: "bond_global_agg_eur_h",
    terBps: 10,
    hedgedTo: "EUR",
  }),
  item({
    symbol: "8PSG.XETRA",
    vehicle: "etc",
    sleeve: "real_assets",
    exposureKey: "gold",
    terBps: 12,
    distribution: null,
  }),
];

describe("baseline", () => {
  it("picks the cheapest accumulating UCITS fund, skipping blocked and hedged equity", () => {
    const pick = pickCore(universe, "core_equity", ES);
    expect(pick?.item.symbol).toBe("SPYI.XETRA");
    expect(pick?.reasons).toEqual(["accumulating", "home_currency", "lowest_ter"]);
  });

  it("keeps what the user already holds, even a distributing class", () => {
    const held = universe.map((i) => (i.symbol === "VWRL.AS" ? { ...i, held: true } : i));
    expect(pickCore(held, "core_equity", ES)?.item.symbol).toBe("VWRL.AS");
  });

  it("ranks unknown TERs last and breaks ties by symbol", () => {
    expect(pickCore(universe, "fixed_income", ES)?.item.symbol).toBe("EUNA.XETRA");
    const onlyUnknown = universe.filter((i) => i.terBps === null);
    expect(pickCore(onlyUnknown, "core_equity", ES)?.reasons).toContain("ter_unknown");
    // Outside Spain the share class doesn't matter: VWCE and VWRL tie, then by symbol.
    expect(
      pickCore(onlyUnknown, "core_equity", { home: "EUR", jurisdiction: "other" })?.item.symbol,
    ).toBe("VWCE.XETRA");
  });

  it("builds a full tier: weights sum to 100% and a missing sleeve goes to cash", () => {
    const b = buildBaseline("moderate", universe, ES);
    expect(b.lines.map((l) => [l.sleeve, l.pick?.item.symbol ?? null, l.weightBps])).toEqual([
      ["core_equity", "SPYI.XETRA", 6_000],
      ["fixed_income", "EUNA.XETRA", 3_000],
      ["real_assets", "8PSG.XETRA", 700],
      ["cash", null, 300],
    ]);
    const noGold = buildBaseline(
      "moderate",
      universe.filter((i) => i.exposureKey !== "gold"),
      ES,
    );
    expect(noGold.missing).toEqual(["real_assets"]);
    expect(noGold.lines.find((l) => l.sleeve === "cash")?.weightBps).toBe(1_000);
    expect(noGold.lines.reduce((s, l) => s + l.weightBps, 0)).toBe(10_000);
  });
});
