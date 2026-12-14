import { describe, expect, it } from "vitest";
import { seededRandom } from "../projection";
import { TIER_SPECS } from "../tiers";
import { BPS, TIERS } from "../types";
import {
  type Asset,
  impliedReturns,
  MIN_LINE_BPS,
  optimize,
  posteriorReturns,
  solve,
  tierConstraints,
  utility,
  type View,
} from "./optimize";

/** Covariance from volatilities and a correlation per pair of groups. */
const VOL = { eq: 0.15, bond: 0.05, gold: 0.15 };

function setup(tier: (typeof TIERS)[number], extras = { tilts: 4, bonds: 2, satellites: 10 }) {
  const spec = TIER_SPECS[tier];
  const f = (bps: number) => bps / BPS;
  const assets: Asset[] = [
    { listingId: 1, sleeve: "core_equity", kind: "anchor", target: f(spec.equity.target), cap: 1 },
    {
      listingId: 2,
      sleeve: "fixed_income",
      kind: "anchor",
      target: f(spec.fixedIncome.target),
      cap: 1,
    },
    {
      listingId: 3,
      sleeve: "real_assets",
      kind: "anchor",
      target: f(spec.realAssets.target),
      cap: 1,
    },
  ];
  const vols: number[] = [VOL.eq, VOL.bond, VOL.gold];
  const loads: number[] = [1, 0.1, 0.1];
  const add = (
    n: number,
    asset: Omit<Asset, "listingId">,
    vol: number,
    load: number,
    from: number,
  ) => {
    for (let i = 0; i < n; i++) {
      assets.push({ listingId: from + i, ...asset });
      vols.push(vol);
      loads.push(load);
    }
  };
  const tilt = { kind: "tilt", target: 0 } as const;
  add(
    extras.tilts,
    { ...tilt, sleeve: "core_equity", cap: f(spec.tilts.equityMaxBps) },
    0.17,
    0.9,
    10,
  );
  add(
    extras.bonds,
    { ...tilt, sleeve: "fixed_income", cap: f(spec.tilts.bondMaxShare) * f(spec.fixedIncome.max) },
    0.04,
    0.1,
    20,
  );
  if (spec.satellite.max > 0) {
    const cap = f(spec.caps.stock ?? 0);
    add(
      extras.satellites,
      { sleeve: "satellite", kind: "satellite", target: 0, cap },
      0.3,
      0.6,
      30,
    );
  }
  // One common factor plus, for the bonds, a second one they share.
  const cov = assets.map((a, i) =>
    assets.map((b, j) => {
      if (i === j) return vols[i]! ** 2;
      const bonds = a.sleeve === "fixed_income" && b.sleeve === "fixed_income" ? 0.8 : 0;
      return Math.max(bonds, loads[i]! * loads[j]!) * vols[i]! * vols[j]!;
    }),
  );
  const target = assets.map((a) => a.target);
  const riskAversion = 4;
  const prior = impliedReturns(cov, target, riskAversion);
  const index = new Map(assets.map((a, i) => [a.listingId, i]));
  const run = (views: View[], from = assets) =>
    optimize({
      assets: from,
      cov,
      returns: posteriorReturns(cov, prior, views, index),
      riskAversion,
      spec,
    });
  const view = (listingId: number, excess: number, confidence = 0.5): View => {
    const i = index.get(listingId)!;
    const j = assets[i]!.sleeve === "fixed_income" ? 1 : 0;
    const versus = assets[j]!.listingId;
    return {
      source: "factor",
      listingId,
      versus,
      beta: cov[i]![j]! / cov[j]![j]!,
      excess,
      confidence,
    };
  };
  return { spec, assets, cov, target, prior, riskAversion, index, run, view };
}

describe("posteriorReturns", () => {
  it("gives the prior back without views", () => {
    const { cov, prior, index } = setup("moderate");
    expect(posteriorReturns(cov, prior, [], index)).toEqual(prior);
  });

  it("moves the fund by its confidence and leaves its anchor's return alone", () => {
    const { cov, prior, index, view } = setup("moderate");
    const after = posteriorReturns(cov, prior, [view(30, 0.02, 0.5)], index);
    expect(after[index.get(30)!]! - prior[index.get(30)!]!).toBeCloseTo(0.01, 6);
    expect(after[0]).toBeCloseTo(prior[0]!, 10);
  });
});

describe("solve", () => {
  it("beats every random mix inside the limits", () => {
    const { spec, assets, cov, prior, riskAversion, index, view } = setup("aggressive");
    const returns = posteriorReturns(cov, prior, [view(30, 0.03), view(31, -0.02)], index);
    const constraints = tierConstraints(assets, spec);
    const best = solve({ assets, cov, returns, riskAversion, constraints })!;
    const value = utility(best, { cov, returns, riskAversion });
    const next = seededRandom(5);
    let feasible = 0;
    for (let k = 0; k < 20_000; k++) {
      const size = 10 ** (-1 - 3 * next());
      const x = best.map((w, i) =>
        Math.min(assets[i]!.cap, Math.max(0, w + (next() - 0.5) * size)),
      );
      const ok = constraints.every((c) => {
        const v = c.coef.reduce((s, a, i) => s + a * x[i]!, 0);
        return v >= c.min - 1e-12 && v <= c.max + 1e-12;
      });
      if (!ok) continue;
      feasible += 1;
      expect(utility(x, { cov, returns, riskAversion })).toBeLessThanOrEqual(value + 1e-7);
    }
    expect(feasible).toBeGreaterThan(50);
  });

  it("is null when the limits can't all hold", () => {
    const { spec, assets, cov, prior, riskAversion } = setup("moderate");
    const noBonds = assets.map((a) => (a.sleeve === "fixed_income" ? { ...a, cap: 0 } : a));
    expect(
      solve({
        assets: noBonds,
        cov,
        returns: prior,
        riskAversion,
        constraints: tierConstraints(noBonds, spec),
      }),
    ).toBeNull();
  });
});

describe("optimize", () => {
  it("gives the rules-based mix back without views, in every tier", () => {
    for (const tier of TIERS) {
      const { run, spec } = setup(tier);
      expect([...run([])!]).toEqual([
        [1, spec.equity.target],
        [2, spec.fixedIncome.target],
        [3, spec.realAssets.target],
      ]);
    }
  });

  it("keeps bands, caps, tilt limits and counts under any views", () => {
    const next = seededRandom(11);
    for (const tier of TIERS) {
      const { run, view, assets, spec } = setup(tier);
      for (let k = 0; k < 25; k++) {
        const views = assets
          .filter((a) => a.kind !== "anchor")
          .map((a) => view(a.listingId, (next() - 0.4) * 0.1, 0.1 + 0.8 * next()));
        const weights = run(views);
        expect(weights).not.toBeNull();
        const w = (test: (a: Asset) => boolean) =>
          assets.filter(test).reduce((s, a) => s + (weights!.get(a.listingId) ?? 0), 0);
        const lines = (test: (a: Asset) => boolean) =>
          assets.filter((a) => test(a) && weights!.has(a.listingId));
        const within = (v: number, band: { min: number; max: number }) => {
          expect(v).toBeGreaterThanOrEqual(band.min);
          expect(v).toBeLessThanOrEqual(band.max);
        };
        const core = (a: Asset) => a.sleeve === "core_equity";
        const bonds = (a: Asset) => a.sleeve === "fixed_income";
        const isTilt = (a: Asset) => a.kind === "tilt";
        within(
          w((a) => core(a) || a.sleeve === "satellite"),
          spec.equity,
        );
        within(
          w((a) => a.sleeve === "satellite"),
          spec.satellite,
        );
        within(w(bonds), spec.fixedIncome);
        within(
          w((a) => a.sleeve === "real_assets"),
          spec.realAssets,
        );
        within(BPS - w(() => true), spec.cash);
        expect(w((a) => core(a) && !isTilt(a))).toBeGreaterThanOrEqual(
          (w(core) * spec.tilts.anchorMinShare) / BPS,
        );
        expect(w((a) => bonds(a) && isTilt(a))).toBeLessThanOrEqual(
          (w(bonds) * spec.tilts.bondMaxShare) / BPS,
        );
        expect(lines((a) => core(a) && isTilt(a)).length).toBeLessThanOrEqual(2);
        expect(lines((a) => bonds(a) && isTilt(a)).length).toBeLessThanOrEqual(1);
        expect(lines((a) => a.kind === "satellite").length).toBeLessThanOrEqual(6);
        for (const a of lines((x) => x.kind !== "anchor")) {
          const bps = weights!.get(a.listingId)!;
          expect(bps).toBeLessThanOrEqual(Math.round(a.cap * BPS));
          expect(bps).toBeGreaterThanOrEqual(MIN_LINE_BPS);
          expect(bps % 10).toBe(0);
        }
      }
    }
  });

  it("keeps tilts within their share after the sleeve is rounded", () => {
    const { spec } = setup("moderate");
    const asset = (listingId: number, over: Pick<Asset, "sleeve" | "kind" | "cap">): Asset => ({
      listingId,
      target: 0,
      ...over,
    });
    // Worth buying up to every cap: 25.24% in bonds, 40% of it in the tilt.
    const weights = optimize({
      assets: [
        asset(1, { sleeve: "core_equity", kind: "anchor", cap: 0.65 }),
        asset(2, { sleeve: "fixed_income", kind: "anchor", cap: 0.15144 }),
        asset(3, { sleeve: "real_assets", kind: "anchor", cap: 0.05 }),
        asset(4, { sleeve: "fixed_income", kind: "tilt", cap: 0.10096 }),
      ],
      cov: [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? 0.01 : 0))),
      returns: [0.1, 0.1, 0.1, 0.1],
      riskAversion: 1,
      spec,
    })!;
    // Rounded on its own the tilt would be 10.1% of a 25.2% sleeve: above 40%.
    expect([weights.get(2), weights.get(4)]).toEqual([1_520, 1_000]);
  });

  it("adds what a view favours and ignores what it doesn't", () => {
    const { run, view } = setup("moderate");
    const weights = run([view(30, 0.03), view(31, -0.03)])!;
    expect(weights.get(30)).toBeGreaterThan(0);
    expect(weights.has(31)).toBe(false);
  });

  it("sells less of what is expensive to sell", () => {
    const { run, assets } = setup("moderate");
    const holding = (sellCost: number) =>
      assets.map((a) =>
        a.listingId === 1 ? { ...a, held: { weight: 0.9, buyCost: 0, sellCost } } : a,
      );
    expect(run([], holding(0))!.get(1)).toBe(6_000);
    expect(run([], holding(0.02))!.get(1)).toBeGreaterThan(6_000);
  });
});
