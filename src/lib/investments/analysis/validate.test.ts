import { describe, expect, it } from "vitest";
import { source, universe } from "@/test/invest-fixtures";
import { type BaselineOptions, buildBaseline } from "../baseline";
import { TIER_SPECS } from "../tiers";
import { BPS, type Tier } from "../types";
import { selectCandidates } from "./candidates";
import type { AnalysisAnswer } from "./schema";
import {
  baselinePlan,
  MAX_REASON_CHARS,
  type ResolvedSource,
  type ValidateContext,
  validateAnswer,
} from "./validate";

const ES: BaselineOptions = { home: "EUR", jurisdiction: "ES" };
const { items, list } = universe();

const HEADLINE: ResolvedSource = {
  id: "N1",
  title: "Stocks climb as rates ease",
  url: "https://news.example.com/a",
  publisher: "Example",
  publishedAt: Date.parse("2026-11-18T10:00:00Z"),
};

function ctx(tier: Tier, candidatesTier: Tier = tier): ValidateContext {
  const baseline = buildBaseline(tier, list, ES);
  return {
    spec: TIER_SPECS[tier],
    baseline,
    candidates: selectCandidates(candidatesTier, list, buildBaseline(candidatesTier, list, ES), ES),
    headlines: new Map([[HEADLINE.id, HEADLINE]]),
  };
}

const h = (symbol: string, weight: number, extra: Partial<AnalysisAnswer["holdings"][0]> = {}) => ({
  symbol,
  weight,
  reason: `Why ${symbol}`,
  stats: [],
  sources: [],
  ...extra,
});

const answer = (holdings: AnalysisAnswer["holdings"]): AnalysisAnswer => ({
  holdings,
  summary: "A balanced mix.",
  continuity: "First plan.",
  proposals: [],
});

function weightOf(result: ReturnType<typeof validateAnswer>, symbol: string): number | undefined {
  return result.ok ? result.plan.holdings.find((x) => x.symbol === symbol)?.weightBps : undefined;
}

describe("validateAnswer", () => {
  it("accepts a plan inside the bands and scales it to exactly 100%", () => {
    const result = validateAnswer(
      answer([
        h("WRLD.XETRA", 55),
        h("TECH.XETRA", 4),
        h("BOND.XETRA", 30),
        h("GOLD.XETRA", 7),
        h("CASH", 3.5),
      ]),
      ctx("moderate"),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const total = result.plan.holdings.reduce((s, x) => s + x.weightBps, 0) + result.plan.cashBps;
    expect(total).toBe(BPS);
    expect(result.plan.origin).toBe("llm");
    expect(result.plan.summary).toBe("A balanced mix.");
  });

  it("asks for a repair when the weights don't sum to about 100%", () => {
    const result = validateAnswer(
      answer([h("WRLD.XETRA", 30), h("BOND.XETRA", 15), h("GOLD.XETRA", 5)]),
      ctx("moderate"),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.code)).toContain("weights_sum");
    expect(result.issues[0]?.detail).toMatch(/50%/);
  });

  it("refuses a weighted symbol outside the candidates, and drops a negligible one", () => {
    const base = [h("WRLD.XETRA", 55), h("BOND.XETRA", 30), h("GOLD.XETRA", 7), h("CASH", 8)];

    const big = validateAnswer(answer([...base.slice(0, 3), h("SPY.US", 8)]), ctx("moderate"));
    expect(big.ok).toBe(false);
    // Its weight is left out of the sum too, so the repair asks for both.
    if (!big.ok) expect(big.issues.map((i) => i.code)).toEqual(["unknown_symbol", "weights_sum"]);

    const tiny = validateAnswer(answer([...base, h("FOO.US", 0.4)]), ctx("moderate"));
    expect(tiny.ok).toBe(true);
    expect(tiny.notes).toContainEqual({ code: "dropped_symbol", symbol: "FOO.US" });
  });

  it("keeps exactly one fund per core sleeve", () => {
    const two = validateAnswer(
      answer([
        h("WRLD.XETRA", 30),
        h("WRL2.XETRA", 30),
        h("BOND.XETRA", 30),
        h("GOLD.XETRA", 7),
        h("CASH", 3),
      ]),
      ctx("moderate"),
    );
    expect(two.ok).toBe(false);
    if (!two.ok) expect(two.issues.map((i) => i.code)).toContain("core_extra");

    const none = validateAnswer(
      answer([h("WRLD.XETRA", 60), h("GOLD.XETRA", 10), h("CASH", 30)]),
      ctx("moderate"),
    );
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.issues.map((i) => i.code)).toContain("core_missing");
  });

  it("refuses satellites in a tier that has none", () => {
    // Moderate's candidates include satellites; the conservative tier allows none.
    const result = validateAnswer(
      answer([
        h("WRLD.XETRA", 35),
        h("TECH.XETRA", 4),
        h("BOND.XETRA", 51),
        h("GOLD.XETRA", 5),
        h("CASH", 5),
      ]),
      ctx("conservative", "moderate"),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.map((i) => i.code)).toContain("satellite_not_allowed");
  });

  it("clamps a satellite over its cap and gives the excess to the core equity fund", () => {
    // Moderate caps a single stock at 2.5% of the portfolio.
    const result = validateAnswer(
      answer([
        h("WRLD.XETRA", 52),
        h("ASML.AS", 5),
        h("BOND.XETRA", 30),
        h("GOLD.XETRA", 8),
        h("CASH", 5),
      ]),
      ctx("moderate"),
    );
    expect(result.ok).toBe(true);
    expect(weightOf(result, "ASML.AS")).toBe(250);
    expect(weightOf(result, "WRLD.XETRA")).toBe(5_450);
    expect(result.notes).toContainEqual({ code: "clamped_cap", symbol: "ASML.AS" });
  });

  it("asks for a repair when a sleeve leaves its band", () => {
    const result = validateAnswer(
      answer([h("WRLD.XETRA", 75), h("BOND.XETRA", 20), h("GOLD.XETRA", 5)]),
      ctx("moderate"),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.every((i) => i.code === "band")).toBe(true);
    expect(result.issues.map((i) => i.detail).join(" ")).toMatch(/equity is 75%/);
  });

  it("resolves cited stats and headline ids to stored values, dropping the rest", () => {
    const result = validateAnswer(
      answer([
        h("WRLD.XETRA", 55, { stats: ["ret1y", "made_up"], sources: ["n1", "N9"] }),
        h("BOND.XETRA", 30),
        h("GOLD.XETRA", 7),
        h("CASH", 8),
      ]),
      ctx("moderate"),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const world = result.plan.holdings.find((x) => x.symbol === "WRLD.XETRA");
    expect(world?.stats).toEqual([{ key: "ret1y", value: 0.12 }]);
    expect(world?.sources).toEqual([HEADLINE]);
    expect(result.notes.filter((n) => n.code === "dropped_citation")).toHaveLength(2);
  });

  it("marks the baseline fund a swap replaces, and cleans the model's text", () => {
    const longReason = `Lower tracking difference‮${"x".repeat(800)}`;
    const result = validateAnswer(
      answer([
        h("WRL2.XETRA", 55, { reason: longReason }),
        h("BOND.XETRA", 30),
        h("GOLD.XETRA", 7),
        h("CASH", 8),
      ]),
      ctx("moderate"),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const swapped = result.plan.holdings.find((x) => x.symbol === "WRL2.XETRA");
    expect(swapped?.replacesListingId).toBe(items.wrld.listingId);
    expect(swapped?.reason?.length).toBeLessThanOrEqual(MAX_REASON_CHARS);
    expect(swapped?.reason).not.toContain("‮");
    expect(result.plan.holdings.find((x) => x.symbol === "BOND.XETRA")?.replacesListingId).toBe(
      null,
    );
  });
});

describe("baselinePlan", () => {
  it("turns the baseline into holdings with default stats and the cash line as cash", () => {
    const baseline = buildBaseline("moderate", list, ES);
    const plan = baselinePlan(
      baseline,
      new Map([[items.wrld.listingId, { stats: items.wrld.stats, beta: 1 }]]),
    );
    expect(plan.origin).toBe("baseline");
    expect(plan.holdings.map((x) => x.symbol)).toEqual(["WRLD.XETRA", "BOND.XETRA", "GOLD.XETRA"]);
    expect(plan.cashBps).toBe(TIER_SPECS.moderate.cash.target);
    expect(plan.holdings[0]?.stats.map((s) => s.key)).toEqual([
      "ret1y",
      "ret3y",
      "vol1y",
      "maxDD",
      "ter",
    ]);
    // Without series data a fund still shows its TER.
    expect(plan.holdings[1]?.stats.map((s) => s.key)).toEqual(["ter"]);
  });
});

describe("tilts", () => {
  const usa = source({ symbol: "USA.XETRA", exposureKey: "eq_us", terBps: 7 });
  const jpn = source({ symbol: "JPN.XETRA", exposureKey: "eq_japan", terBps: 12 });
  const em = source({ symbol: "EMKT.XETRA", exposureKey: "eq_em", terBps: 18 });
  const short = source({
    symbol: "SHRT.XETRA",
    sleeve: "fixed_income",
    exposureKey: "bond_eur_gov_short",
    terBps: 10,
  });
  const all = [...list, usa, jpn, em, short];
  const tiltCtx = (tier: Tier): ValidateContext => {
    const baseline = buildBaseline(tier, all, ES);
    return {
      spec: TIER_SPECS[tier],
      baseline,
      candidates: selectCandidates(tier, all, baseline, ES),
      headlines: new Map(),
    };
  };

  it("offers one tilt per exposure, never the anchor's own", () => {
    const tilts = tiltCtx("moderate").candidates.filter((c) => c.kind === "tilt");
    expect(tilts.map((c) => c.symbol).sort()).toEqual([
      "EMKT.XETRA",
      "JPN.XETRA",
      "SHRT.XETRA",
      "USA.XETRA",
    ]);
  });

  it("accepts tilts within the limits, as extra lines of their core sleeve", () => {
    const result = validateAnswer(
      answer([
        h("WRLD.XETRA", 48),
        h("USA.XETRA", 7),
        h("BOND.XETRA", 20),
        h("SHRT.XETRA", 10),
        h("GOLD.XETRA", 7),
        h("TECH.XETRA", 5),
        h("CASH", 3),
      ]),
      tiltCtx("moderate"),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const usaLine = result.plan.holdings.find((x) => x.symbol === "USA.XETRA");
    expect(usaLine).toMatchObject({ sleeve: "core_equity", replacesListingId: null });
  });

  it("clamps an oversized equity tilt into the anchor", () => {
    const result = validateAnswer(
      answer([
        h("WRLD.XETRA", 45),
        h("USA.XETRA", 10),
        h("BOND.XETRA", 30),
        h("GOLD.XETRA", 7),
        h("TECH.XETRA", 5),
        h("CASH", 3),
      ]),
      tiltCtx("moderate"),
    );
    expect(weightOf(result, "USA.XETRA")).toBe(800);
    expect(weightOf(result, "WRLD.XETRA")).toBe(4_700);
  });

  it("refuses more tilt funds than allowed, a thin anchor or a large bond tilt", () => {
    const tooMany = validateAnswer(
      answer([
        h("WRLD.XETRA", 40),
        h("USA.XETRA", 5),
        h("JPN.XETRA", 5),
        h("EMKT.XETRA", 5),
        h("BOND.XETRA", 30),
        h("GOLD.XETRA", 7),
        h("CASH", 8),
      ]),
      tiltCtx("moderate"),
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.issues.map((i) => i.code)).toContain("too_many_tilts");

    // Aggressive: two 12-point tilts beside a 44% anchor leave it 65% of the sleeve.
    const thin = validateAnswer(
      answer([
        h("WRLD.XETRA", 44),
        h("USA.XETRA", 12),
        h("JPN.XETRA", 12),
        h("BOND.XETRA", 15),
        h("GOLD.XETRA", 5),
        h("TECH.XETRA", 5),
        h("CASH", 7),
      ]),
      tiltCtx("aggressive"),
    );
    expect(thin.ok).toBe(false);
    if (!thin.ok) expect(thin.issues.map((i) => i.code)).toContain("tilt_share");

    const bondHeavy = validateAnswer(
      answer([
        h("WRLD.XETRA", 60),
        h("BOND.XETRA", 15),
        h("SHRT.XETRA", 15),
        h("GOLD.XETRA", 7),
        h("CASH", 3),
      ]),
      tiltCtx("moderate"),
    );
    expect(bondHeavy.ok).toBe(false);
    if (!bondHeavy.ok) expect(bondHeavy.issues.map((i) => i.code)).toContain("tilt_share");
  });
});
