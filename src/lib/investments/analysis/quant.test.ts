import { describe, expect, it } from "vitest";
import { source, stats, universe } from "@/test/invest-fixtures";
import { buildBaseline } from "../baseline";
import { resolveCma } from "../cma";
import { addDays } from "../exchanges";
import type { MemoryEvent } from "../memory-digest";
import { seededRandom } from "../projection";
import type { SeriesStats } from "../stats";
import { bandBreaks, TIER_SPECS } from "../tiers";
import { BPS, TIERS, type Tier } from "../types";
import { type CandidateSource, selectCandidates } from "./candidates";
import { scoreFactors } from "./factors";
import { buildQuant, dismissedSymbols, planRisk, quantLines, switchValue } from "./quant";
import type { WeeklyLevels } from "./risk";
import { planWeights } from "./validate";

const ES = { home: "EUR", jurisdiction: "ES" } as const;
const FREE = () => ({ weight: 0, feeRate: 0.0025, taxRate: 0 });

/** Every price signal agrees on how strong a fund is. */
const trending = (y1: number, vol: number): SeriesStats => ({
  ...stats(y1, vol),
  returns: { ...stats(y1, vol).returns, m6: y1 / 2 },
  sma50: 95 * (1 + y1 / 5),
  sma200Gap: y1 / 4,
  drawdown52w: -0.25 + y1 / 4,
});

/** The fixture universe plus enough stocks and equity tilts to be compared. */
function market(shape: (y1: number, vol: number) => SeriesStats) {
  const stocks = [0.6, 0.45, 0.3, 0.15, 0, -0.2].map((y1, i) =>
    source({
      symbol: `STK${i}.AS`,
      vehicle: "stock",
      sleeve: "satellite",
      exposureKey: "single_stock",
      distribution: null,
      terBps: null,
      stats: shape(y1, 0.25 + i / 50),
    }),
  );
  const tilts = (["eq_us", "eq_europe", "eq_japan", "eq_em"] as const).map((exposureKey, i) =>
    source({ symbol: `TLT${i}.XETRA`, exposureKey, stats: shape(0.3 - i / 10, 0.14) }),
  );
  const raw: CandidateSource[] = [...universe().list, ...stocks, ...tilts];
  const scores = scoreFactors(raw);
  const list = raw.map((s) => ({ ...s, factors: scores.get(s.listingId) ?? null }));

  const next = seededRandom(3);
  const draw = () => next() + next() + next() - 1.5;
  const world = Array.from({ length: 160 }, () => 0.001 + draw() * 0.04);
  const rates = Array.from({ length: 160 }, () => draw() * 0.012);
  const weekly = new Map<number, WeeklyLevels>();
  for (const s of list) {
    const bond = s.sleeve === "fixed_income";
    const own = s.vehicle === "stock" ? 0.07 : s.sleeve === "core_equity" ? 0.01 : 0.03;
    let value = 100;
    const levels = new Map([["2023-01-02", value]]);
    world.forEach((w, t) => {
      const r = bond
        ? rates[t]! + draw() * 0.002
        : (s.sleeve === "real_assets" ? 0.1 : 1) * w + draw() * own;
      value *= 1 + r;
      levels.set(addDays("2023-01-02", 7 * (t + 1)), value);
    });
    weekly.set(s.listingId, levels);
  }
  return { list, weekly };
}

const { list, weekly } = market(trending);

function quant(tier: Tier, over: Partial<Parameters<typeof buildQuant>[0]> = {}, from = list) {
  const baseline = buildBaseline(tier, from, ES);
  return buildQuant({
    tier,
    baseline,
    candidates: selectCandidates(tier, from, baseline, ES),
    current: [],
    weekly,
    cma: resolveCma(null, null),
    macro: {},
    costOf: FREE,
    allowSells: false,
    dismissed: new Set(),
    ...over,
  });
}

const symbols = (p: { holdings: { symbol: string }[] }) => p.holdings.map((h) => h.symbol);

describe("buildQuant", () => {
  it("makes a plan inside the tier's bands, anchored on the baseline's funds", () => {
    for (const tier of TIERS) {
      const plan = quant(tier)!.plan!;
      expect(plan.origin).toBe("quant");
      expect(bandBreaks(TIER_SPECS[tier], planWeights(plan))).toEqual([]);
      expect(symbols(plan)).toEqual(
        expect.arrayContaining(["WRLD.XETRA", "BOND.XETRA", "GOLD.XETRA"]),
      );
      expect(plan.holdings.reduce((s, h) => s + h.weightBps, plan.cashBps)).toBe(BPS);
    }
  });

  it("favours high scores and gives a low one nothing", () => {
    const held = symbols(quant("aggressive")!.plan!);
    expect(held).toContain("STK0.AS");
    expect(held).not.toContain("STK5.AS");
    expect(symbols(quant("conservative")!.plan!).some((s) => s.startsWith("STK"))).toBe(false);
  });

  it("gives the baseline back when nothing has a score", () => {
    const blank = list.map((s) => ({ ...s, factors: null }));
    const plan = quant("moderate", {}, blank)!.plan!;
    expect(plan.holdings.map((h) => [h.symbol, h.weightBps])).toEqual([
      ["WRLD.XETRA", 6_000],
      ["BOND.XETRA", 3_000],
      ["GOLD.XETRA", 700],
    ]);
  });

  it("doesn't buy a satellite on one signal out of many", () => {
    const thin = market(stats);
    const plan = quant("aggressive", { weekly: thin.weekly }, thin.list)!.plan!;
    expect(symbols(plan).some((s) => s.startsWith("STK"))).toBe(false);
  });

  it("takes the model's ratings as small views that never break a band", () => {
    const stock = list.find((s) => s.symbol === "STK1.AS") as CandidateSource;
    const rated = (view: number, confidence = 1) =>
      quant("aggressive", { ratings: new Map([[stock.listingId, { view, confidence }]]) });
    const viewOf = (r: ReturnType<typeof rated>) =>
      r?.model.views.find((v) => v.source === "ai" && v.listingId === stock.listingId);
    const own = (r: ReturnType<typeof rated>) =>
      r?.plan?.holdings.find((h) => h.symbol === "STK1.AS")?.weightBps ?? 0;
    const [liked, disliked] = [rated(2), rated(-2)];
    expect(viewOf(liked)?.excess).toBeGreaterThan(0);
    expect(viewOf(liked)?.excess).toBeLessThanOrEqual(0.02);
    expect(viewOf(liked)?.confidence).toBeLessThanOrEqual(0.4);
    expect(own(liked)).toBeGreaterThanOrEqual(own(disliked));
    for (const r of [liked, disliked]) {
      expect(bandBreaks(TIER_SPECS.aggressive, planWeights(r!.plan!))).toEqual([]);
    }
    expect(viewOf(rated(0))).toBeUndefined();
    expect(viewOf(rated(1, 0))).toBeUndefined();
  });

  it("lowers the model's part with its record, down to nothing", () => {
    const ratings = new Map(
      list
        .filter((s) => s.vehicle === "stock")
        .map((s, i) => [s.listingId, { view: i % 2 ? 2 : -2, confidence: 1 }]),
    );
    const weights = (r: ReturnType<typeof quant>) =>
      r!.plan!.holdings.map((h) => [h.symbol, h.weightBps]);
    const full = quant("aggressive", { ratings });
    expect(weights(quant("aggressive", { ratings, calibration: 1 }))).toEqual(weights(full));
    const none = quant("aggressive", { ratings, calibration: 0 });
    expect(none!.model.views.some((v) => v.source === "ai")).toBe(false);
    expect(weights(none)).toEqual(weights(quant("aggressive")));
    const ai = (r: ReturnType<typeof quant>) => r!.model.views.filter((v) => v.source === "ai");
    const half = ai(quant("aggressive", { ratings, calibration: 0.5 }));
    ai(full).forEach((v, i) => {
      expect(half[i]!.excess).toBeCloseTo(v.excess / 2);
      expect(half[i]!.confidence).toBeCloseTo(v.confidence / 2);
    });
  });

  it("doesn't bring back what the investor dismissed, nor buy on a stale price", () => {
    expect(symbols(quant("aggressive", { dismissed: new Set(["STK0.AS"]) })!.plan!)).not.toContain(
      "STK0.AS",
    );
    const stale = list.map((s) =>
      s.symbol === "STK0.AS" ? { ...s, fresh: false, held: true } : s,
    );
    expect(symbols(quant("aggressive", {}, stale)!.plan!)).not.toContain("STK0.AS");
  });

  it("is null without history for an anchor, and plans nothing without a sleeve's fund", () => {
    expect(quant("moderate", { weekly: new Map() })).toBeNull();
    const noBonds = list.filter((s) => s.sleeve !== "fixed_income");
    expect(quant("moderate", {}, noBonds)!.plan).toBeNull();
  });

  it("explains each line with its score and share of the risk", () => {
    const { plan, model } = quant("aggressive")!;
    const risk = planRisk(plan!, model, weekly)!;
    expect(risk.volatility).toBeGreaterThan(0.05);
    expect(risk.volatility).toBeLessThan(0.3);
    expect(risk.lines.reduce((s, l) => s + l.riskShare, 0)).toBeCloseTo(1);
    const byId = new Map(list.map((s) => [s.listingId, s]));
    const anchor = plan!.holdings[0]!;
    const lines = quantLines(plan!, risk, (id) => byId.get(id), new Set([anchor.listingId]));
    expect(lines.get(anchor.listingId)).toMatchObject({
      score: null,
      factors: [],
      z: {},
      ai: null,
    });
    const top = plan!.holdings.find((h) => h.symbol === "STK0.AS")!;
    const neutral = { view: 0, confidence: 0.4 };
    const opinions = new Map([anchor, top].map((h) => [h.listingId, neutral]));
    const rated = quantLines(
      plan!,
      risk,
      (id) => byId.get(id),
      new Set([anchor.listingId]),
      opinions,
    );
    expect(rated.get(anchor.listingId)!.ai).toBeNull();
    expect(rated.get(top.listingId)!.ai).toEqual(neutral);
    expect(lines.get(top.listingId)!.z.momentum).toBeGreaterThan(0);
    expect(lines.get(top.listingId)!.score).toBeGreaterThan(0);
    expect(lines.get(top.listingId)!.factors.length).toBeGreaterThan(0);
  });
});

const NO_COST = () => ({ buyRate: 0, sellRate: 0 });

describe("switchValue", () => {
  it("weighs the utility gained against fees and tax", () => {
    const { plan, model } = quant("aggressive")!;
    const before = buildBaseline("aggressive", list, ES).lines.flatMap((l) =>
      l.pick ? [{ listingId: l.pick.item.listingId, weightBps: l.weightBps }] : [],
    );
    const free = switchValue(before, plan!.holdings, model, NO_COST)!;
    expect(free.gainBps).toBeGreaterThan(0);
    expect(free.costBps).toBe(0);
    const taxed = switchValue(before, plan!.holdings, model, () => ({
      buyRate: 0.0025,
      sellRate: 0.0525,
    }))!;
    const buysOnly = switchValue(before, plan!.holdings, model, () => ({
      buyRate: 0.0025,
      sellRate: 0,
    }))!;
    expect(buysOnly.costBps).toBeGreaterThan(0);
    expect(taxed.costBps).toBeGreaterThan(buysOnly.costBps);
    expect(switchValue(plan!.holdings, plan!.holdings, model, NO_COST)).toEqual({
      gainBps: 0,
      costBps: 0,
    });
    expect(switchValue([{ listingId: -1, weightBps: 100 }], before, model, NO_COST)).toBeNull();
  });
});

describe("dismissedSymbols", () => {
  const now = Date.parse("2026-12-12T00:00:00Z");
  const event = (kind: MemoryEvent["kind"], symbol: string, days: number, tier: Tier | null) => ({
    key: `${kind}${symbol}${days}`,
    at: now - days * 86_400_000,
    kind,
    tier,
    symbol,
    detail: null,
  });

  it("counts recent dismissals in the tier, unless it was bought since", () => {
    const events = [
      event("bought", "B", 5, null),
      event("rec_dismissed", "A", 10, "moderate"),
      event("rec_dismissed", "B", 10, "moderate"),
      event("rec_dismissed", "C", 10, "aggressive"),
      event("rec_dismissed", "D", 120, "moderate"),
    ];
    expect([...dismissedSymbols(events, "moderate", now)]).toEqual(["A"]);
  });
});
