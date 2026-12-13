import { describe, expect, it } from "vitest";
import { source, stats } from "@/test/invest-fixtures";
import type { CandidateSource } from "./candidates";
import { FACTORS, factorLine, leadingFactors, scoreFactors, zScorer } from "./factors";

const stock = (symbol: string, y1: number, over: Partial<CandidateSource> = {}) =>
  source({
    symbol,
    vehicle: "stock",
    sleeve: "satellite",
    exposureKey: "single_stock",
    stats: stats(y1, 0.25),
    ...over,
  });

const PEERS = [0.05, 0.1, 0.15, 0.2, 0.25].map((y1, i) => stock(`P${i}.AS`, y1));

describe("zScorer", () => {
  it("has mean 0 over the peers and caps an outlier at the peers' range", () => {
    const z = zScorer([1, 2, 3, 4, 5])!;
    expect(z(3)).toBeCloseTo(0);
    expect(z(2)).toBeCloseTo(-z(4));
    // Winsorized: a thousand is no better than the peers' 95th percentile.
    expect(z(1_000)).toBeCloseTo(z(5));
  });

  it("says nothing with too few peers or no spread", () => {
    expect(zScorer([1, 2, 3])).toBeNull();
    expect(zScorer([2, 2, 2, 2, 2])).toBeNull();
  });
});

describe("switched-off factors", () => {
  it("weigh nothing and are never given as a reason", () => {
    const without = scoreFactors(PEERS, new Set(["momentum"]));
    const all = scoreFactors(PEERS);
    const best = PEERS[4]!.listingId;
    expect(all.get(best)!.composite).toBeGreaterThan(0);
    expect(without.get(best)!.z.momentum).toBeNull();
    expect(leadingFactors(without.get(best)!)).not.toContain("momentum");
    expect(without.get(best)!.composite).not.toBeCloseTo(all.get(best)!.composite);
  });

  it("leave a score of 0 when none is left", () => {
    const none = scoreFactors(PEERS, new Set(FACTORS));
    for (const p of PEERS)
      expect(none.get(p.listingId)).toMatchObject({ composite: 0, coverage: 0 });
  });
});

describe("scoreFactors", () => {
  it("ranks momentum on the year without its last month", () => {
    const base = stats(0.2, 0.25);
    // Both are up 20% over the year; one made all of it last month.
    const steady = stock("OLD.AS", 0, { stats: { ...base, returns: { ...base.returns, m1: 0 } } });
    const jump = stock("NEW.AS", 0, { stats: { ...base, returns: { ...base.returns, m1: 0.2 } } });
    const scores = scoreFactors([...PEERS, steady, jump]);
    const momentum = (s: CandidateSource) => scores.get(s.listingId)!.z.momentum!;
    expect(momentum(steady)).toBeGreaterThan(momentum(jump));
  });

  it("counts missing fundamentals as average and reports the coverage", () => {
    const withData = PEERS.map((p, i) => ({
      ...p,
      fundamentals: {
        asOf: "2026-09-30",
        currency: "EUR",
        revenueTtm: 1,
        netIncomeTtm: 1,
        epsTtm: 1,
        revenueGrowth: i / 10,
        netMargin: i / 10,
        roe: i / 10,
        debtToEquity: 1 - i / 10,
        earningsYield: i / 100,
      },
    }));
    const eu = stock("EU.AS", 0.15);
    const scores = scoreFactors([...withData, eu]);
    expect(scores.get(withData[4]!.listingId)!.z.quality).toBeGreaterThan(1);
    expect(scores.get(eu.listingId)!.z).toMatchObject({ quality: null, value: null, growth: null });
    expect(scores.get(eu.listingId)!.coverage).toBeLessThan(
      scores.get(withData[0]!.listingId)!.coverage,
    );
  });

  it("counts a missing reading inside a factor as average too", () => {
    const fundamentals = (i: number) => ({
      asOf: "2026-09-30",
      currency: "EUR",
      revenueTtm: 1,
      netIncomeTtm: 1,
      epsTtm: 1,
      revenueGrowth: i / 10,
      netMargin: i / 10,
      roe: i / 10,
      debtToEquity: 1 - i / 10,
      earningsYield: i / 100,
    });
    const peers = PEERS.map((p, i) => ({ ...p, fundamentals: fundamentals(i) }));
    const partial = stock("PART.AS", 0.25, {
      // Not a peer, so the averages stay as they are.
      fresh: false,
      fundamentals: { ...fundamentals(4), netMargin: null, debtToEquity: null },
    });
    const scores = scoreFactors([...peers, partial]);
    const full = scores.get(peers[4]!.listingId)!;
    const some = scores.get(partial.listingId)!;
    expect(some.z.quality).toBeCloseTo(full.z.quality! / 3);
    // Two of the three quality readings are missing: 0.15 × 2/3 of the weight.
    expect(full.coverage - some.coverage).toBeCloseTo(0.1);
  });

  it("needs a year of data, and compares only within a peer group", () => {
    const young = stock("YNG.AS", 0.9, { stats: stats(0.9, 0.3, 120) });
    const fund = source({ symbol: "TECH.XETRA", sleeve: "satellite", stats: stats(0.9, 0.2) });
    const scores = scoreFactors([...PEERS, young, fund]);
    expect(scores.has(young.listingId)).toBe(false);
    // Alone in its group: nothing to compare with, so no score either way.
    expect(scores.get(fund.listingId)).toMatchObject({ composite: 0, coverage: 0 });
  });

  it("gives the same scores whatever the user holds, and stale prices move no average", () => {
    const plain = [...scoreFactors(PEERS).values()];
    expect([...scoreFactors(PEERS.map((p) => ({ ...p, held: true }))).values()]).toEqual(plain);
    const stale = stock("OLD.AS", 5, { fresh: false });
    const scores = scoreFactors([...PEERS, stale]);
    expect(PEERS.map((p) => scores.get(p.listingId))).toEqual(plain);
    expect(scores.has(stale.listingId)).toBe(true);
  });
});

describe("what drove a score", () => {
  it("names the strongest factors and prints a short prompt line", () => {
    const top = scoreFactors(PEERS).get(PEERS[4]!.listingId)!;
    expect(leadingFactors(top)).toEqual(["momentum"]);
    expect(factorLine(top)).toMatch(/^score=\+0\.\d \(momentum \+\d\.\d\)$/);
    expect(factorLine({ ...top, coverage: 0 })).toBeNull();
  });
});
