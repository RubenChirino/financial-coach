import { MAX_SATELLITE_HOLDINGS, type TierSpec } from "../tiers";
import { BPS, type Sleeve } from "../types";
import { cholesky, choleskySolve, dot, type Matrix, matVec, quadratic, zeros } from "./linalg";

/**
 * The optimizer: from risk and views to weights. Pure.
 *
 * Black–Litterman. The starting point is not a forecast but a question: which
 * expected returns would make the tier's rules-based mix the best one? Those
 * implied returns are the prior. Views ("this fund should do 0.6 points better
 * than the global one, with this confidence") then move them, each by as much
 * as its confidence allows. With no views the optimizer gives the rules-based
 * mix back, so every departure from it is the work of a view (or of the cost
 * of moving away from what is held).
 *
 * The weights maximize `μ·x − δ/2·x'Σx − costs` inside the same limits
 * `validate.ts` checks: bands, caps, tilt limits and at most six satellites.
 */

export type AssetKind = "anchor" | "tilt" | "satellite";

export interface Asset {
  listingId: number;
  sleeve: Exclude<Sleeve, "cash">;
  kind: AssetKind;
  /** The rules-based weight (fraction of the portfolio); 0 for tilts and satellites. */
  target: number;
  /** The most it may weigh on its own; 0 keeps it in the risk model only. */
  cap: number;
  /**
   * Today's weight, and what buying above it or selling below it costs a
   * year, as a share of the amount moved. Absent: moving is free.
   */
  held?: { weight: number; buyCost: number; sellCost: number };
}

/**
 * A fund or stock against `beta` times its sleeve's anchor. Hedging the
 * anchor's own moves out keeps a view about one fund from also becoming a bet
 * on equities as a whole: it never changes the anchor's expected return.
 */
export interface View {
  source: "factor" | "carry" | "ai";
  listingId: number;
  versus: number;
  beta: number;
  /** Expected annual return beyond what the prior already implies for the pair. */
  excess: number;
  /** 0–1: 1 takes the view as certain, 0.5 moves half the way. */
  confidence: number;
}

/** Weight of the prior's own uncertainty; it cancels out because views scale with it. */
const TAU = 0.05;

/** Expected excess returns that make `target` the best mix at this risk aversion. */
export function impliedReturns(cov: Matrix, target: readonly number[], riskAversion: number) {
  return matVec(cov, target).map((v) => v * riskAversion);
}

/**
 * The prior moved by the views: π + τΣP'(PτΣP' + Ω)⁻¹(Q − Pπ), with Ω set from
 * each view's confidence c as (1/c − 1)·pτΣp' (Idzorek's shortcut).
 */
export function posteriorReturns(
  cov: Matrix,
  prior: readonly number[],
  views: readonly View[],
  indexOf: ReadonlyMap<number, number>,
): number[] {
  const rows: { p: number[]; excess: number; confidence: number }[] = [];
  for (const v of views) {
    const i = indexOf.get(v.listingId);
    const j = indexOf.get(v.versus);
    if (i === undefined || j === undefined || i === j || !(v.confidence > 0)) continue;
    const p = new Array<number>(prior.length).fill(0);
    p[i] = 1;
    p[j] = -v.beta;
    rows.push({ p, excess: v.excess, confidence: Math.min(0.99, v.confidence) });
  }
  if (rows.length === 0) return [...prior];
  const covP = rows.map((r) => matVec(cov, r.p).map((v) => v * TAU));
  const inner = rows.map((r, a) =>
    rows.map((_, b) => {
      const shared = dot(r.p, covP[b] as number[]);
      return a === b ? shared / r.confidence : shared;
    }),
  );
  const l = cholesky(inner);
  if (!l) return [...prior];
  // Views are stated beyond the prior, so Q − Pπ is the stated excess itself.
  const pull = choleskySolve(
    l,
    rows.map((r) => r.excess),
  );
  return prior.map(
    (m, i) => m + covP.reduce((s, c, k) => s + (c[i] as number) * (pull[k] as number), 0),
  );
}

// ---------------------------------------------------------------------------
// The quadratic program
// ---------------------------------------------------------------------------

/** `min ≤ coef·x ≤ max`. */
interface Constraint {
  coef: number[];
  min: number;
  max: number;
}

export interface Problem {
  cov: Matrix;
  returns: readonly number[];
  riskAversion: number;
  assets: readonly Asset[];
  constraints: readonly Constraint[];
}

/** The tier's limits as linear constraints over the assets; what they leave is cash. */
export function tierConstraints(assets: readonly Asset[], spec: TierSpec): Constraint[] {
  const f = (bps: number) => bps / BPS;
  const pick = (test: (a: Asset) => boolean) => assets.map((a) => (test(a) ? 1 : 0));
  const equity = (a: Asset) => a.sleeve === "core_equity" || a.sleeve === "satellite";
  const tilt = (sleeve: Sleeve) => (a: Asset) => a.sleeve === sleeve && a.kind === "tilt";
  // tilts ≤ share × sleeve, as Σ tilts − share × Σ sleeve ≤ 0.
  const shareOf = (sleeve: Sleeve, share: number) =>
    assets.map((a) => (a.sleeve === sleeve ? (tilt(sleeve)(a) ? 1 : 0) - share : 0));
  return [
    { coef: pick(equity), min: f(spec.equity.min), max: f(spec.equity.max) },
    { coef: pick((a) => a.sleeve === "satellite"), min: 0, max: f(spec.satellite.max) },
    {
      coef: pick((a) => a.sleeve === "fixed_income"),
      min: f(spec.fixedIncome.min),
      max: f(spec.fixedIncome.max),
    },
    {
      coef: pick((a) => a.sleeve === "real_assets"),
      min: f(spec.realAssets.min),
      max: f(spec.realAssets.max),
    },
    { coef: assets.map(() => 1), min: 1 - f(spec.cash.max), max: 1 - f(spec.cash.min) },
    {
      coef: shareOf("core_equity", 1 - f(spec.tilts.anchorMinShare)),
      min: Number.NEGATIVE_INFINITY,
      max: 0,
    },
    {
      coef: shareOf("fixed_income", f(spec.tilts.bondMaxShare)),
      min: Number.NEGATIVE_INFINITY,
      max: 0,
    },
  ];
}

const clip = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The weight that minimizes `ρ/2·(x − v)²` plus the cost of moving from what is held. */
function settle(asset: Asset, v: number, rho: number): number {
  const h = asset.held;
  let x = v;
  if (h) {
    // Buy up to the first, sell down to the second, stay put in between.
    x = clip(h.weight, v - h.buyCost / rho, v + h.sellCost / rho);
  }
  return clip(x, 0, asset.cap);
}

const RHO = 0.3;
const SIGMA = 1e-6;
const MAX_ITERATIONS = 20_000;
const TOLERANCE = 1e-7;

/**
 * Solves the problem by ADMM (the splitting OSQP uses): alternately an
 * unconstrained quadratic step, whose matrix is factored once, and a clip to
 * the limits. Null when the limits can't all hold or it doesn't settle.
 */
export function solve(problem: Problem): number[] | null {
  const { assets, cov, constraints, returns, riskAversion } = problem;
  const n = assets.length;
  if (n === 0) return null;
  const m = constraints.length;
  const k = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let v = riskAversion * (cov[i]![j] as number) + (i === j ? RHO + SIGMA : 0);
      for (const c of constraints) v += RHO * (c.coef[i] as number) * (c.coef[j] as number);
      k[i]![j] = v;
    }
  }
  const factor = cholesky(k);
  if (!factor) return null;

  let x = assets.map((a) => a.target);
  let z = [...x];
  const u = new Array<number>(n).fill(0);
  let s = constraints.map((c) => clip(dot(c.coef, x), c.min, c.max));
  const w = new Array<number>(m).fill(0);
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    const rhs = x.map((xi, i) => {
      let v = SIGMA * xi + (returns[i] as number) + RHO * ((z[i] as number) - (u[i] as number));
      constraints.forEach((c, r) => {
        v += RHO * (c.coef[i] as number) * ((s[r] as number) - (w[r] as number));
      });
      return v;
    });
    x = choleskySolve(factor, rhs);
    const zNext = assets.map((a, i) => settle(a, (x[i] as number) + (u[i] as number), RHO));
    const ax = constraints.map((c) => dot(c.coef, x));
    const sNext = constraints.map((c, r) =>
      clip((ax[r] as number) + (w[r] as number), c.min, c.max),
    );
    let primal = 0;
    let dual = 0;
    for (let i = 0; i < n; i++) {
      const gap = (x[i] as number) - (zNext[i] as number);
      u[i] = (u[i] as number) + gap;
      primal = Math.max(primal, Math.abs(gap));
      dual = Math.max(dual, Math.abs((zNext[i] as number) - (z[i] as number)));
    }
    for (let r = 0; r < m; r++) {
      const gap = (ax[r] as number) - (sNext[r] as number);
      w[r] = (w[r] as number) + gap;
      primal = Math.max(primal, Math.abs(gap));
      dual = Math.max(dual, Math.abs((sNext[r] as number) - (s[r] as number)));
    }
    z = zNext;
    s = sNext;
    if (primal < TOLERANCE && dual < TOLERANCE) return z;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

/** Smaller tilts and satellites aren't worth an order. */
export const MIN_LINE_BPS = 100;
/** Weights are whole tenths of a percent. */
const STEP_BPS = 10;

export interface OptimizeInput {
  assets: readonly Asset[];
  cov: Matrix;
  /** Expected excess returns per asset (`posteriorReturns`). */
  returns: readonly number[];
  riskAversion: number;
  spec: TierSpec;
}

/** Which funds may stay: the largest within the count limits, none below the minimum line. */
function prune(assets: readonly Asset[], weights: readonly number[], spec: TierSpec): Set<number> {
  const keep = new Set<number>();
  const limits: [(a: Asset) => boolean, number][] = [
    [(a) => a.kind === "anchor", Number.POSITIVE_INFINITY],
    [(a) => a.kind === "tilt" && a.sleeve === "core_equity", spec.tilts.equityFunds],
    [(a) => a.kind === "tilt" && a.sleeve === "fixed_income", spec.tilts.bondFunds],
    [(a) => a.kind === "satellite", MAX_SATELLITE_HOLDINGS],
  ];
  for (const [test, max] of limits) {
    assets
      .map((a, i) => ({ a, i, w: weights[i] as number }))
      .filter((x) => test(x.a) && (x.a.kind === "anchor" || x.w * BPS >= MIN_LINE_BPS - 0.5))
      .sort((p, q) => q.w - p.w || p.a.listingId - q.a.listingId)
      .slice(0, max)
      .forEach((x) => {
        keep.add(x.i);
      });
  }
  return keep;
}

/**
 * The best weights within the tier's limits, in bps per listing; what they
 * leave is cash. Null when the problem has no solution.
 */
export function optimize(input: OptimizeInput): Map<number, number> | null {
  const { spec } = input;
  let assets = input.assets.filter((a) => a.cap > 0);
  // Each round can only drop funds, so this ends.
  for (let round = 0; round <= input.assets.length; round++) {
    const at = assets.map((a) => input.assets.indexOf(a));
    const weights = solve({
      assets,
      cov: at.map((i) => at.map((j) => input.cov[i]![j] as number)),
      returns: at.map((i) => input.returns[i] as number),
      riskAversion: input.riskAversion,
      constraints: tierConstraints(assets, spec),
    });
    if (!weights) return null;
    const keep = prune(assets, weights, spec);
    if (keep.size === assets.length) return toBps(assets, weights, spec);
    assets = assets.filter((_, i) => keep.has(i));
  }
  return null;
}

const step = (bps: number, round: (v: number) => number) => round(bps / STEP_BPS) * STEP_BPS;

/** Takes from the largest tilt of a sleeve what puts its tilts above their share; the anchor gets it. */
function trimTilts(
  members: readonly { a: Asset; bps: number }[],
  groupBps: number,
  spec: TierSpec,
): void {
  const sum = (rows: readonly { bps: number }[]) => rows.reduce((s, x) => s + x.bps, 0);
  for (const [sleeve, share] of [
    ["core_equity", BPS - spec.tilts.anchorMinShare],
    ["fixed_income", spec.tilts.bondMaxShare],
  ] as const) {
    const tilts = members.filter((x) => x.a.sleeve === sleeve && x.a.kind === "tilt");
    const largest = [...tilts].sort((p, q) => q.bps - p.bps)[0];
    if (!largest) continue;
    const sleeveBps = groupBps - sum(members.filter((x) => x.a.kind === "satellite"));
    const over = sum(tilts) - step((sleeveBps * share) / BPS, Math.floor);
    if (over <= 0) continue;
    largest.bps -= over;
    if (largest.bps < MIN_LINE_BPS) largest.bps = 0;
  }
}

/**
 * Whole tenths of a percent. Tilts and satellites round down, so they stay
 * within their caps, and tilts give up what their sleeve's own rounding left
 * them above their share of it; each anchor takes the rest of its sleeve
 * group, and equity (then bonds) absorbs what keeps cash inside its band.
 */
function toBps(
  assets: readonly Asset[],
  weights: readonly number[],
  spec: TierSpec,
): Map<number, number> | null {
  const bps = weights.map((w) => w * BPS);
  const groups = [
    { band: spec.equity, sleeves: ["core_equity", "satellite"] },
    { band: spec.fixedIncome, sleeves: ["fixed_income"] },
    { band: spec.realAssets, sleeves: ["real_assets"] },
  ].map(({ band, sleeves }) => {
    const total = assets.reduce((s, a, i) => s + (sleeves.includes(a.sleeve) ? bps[i]! : 0), 0);
    return { band, sleeves, total: step(total, Math.round) };
  });
  const cash = () => BPS - groups.reduce((s, g) => s + g.total, 0);
  for (const g of groups) {
    while (cash() < spec.cash.min && g.total - STEP_BPS >= g.band.min) g.total -= STEP_BPS;
    while (cash() > spec.cash.max && g.total + STEP_BPS <= g.band.max) g.total += STEP_BPS;
  }
  if (cash() < spec.cash.min || cash() > spec.cash.max) return null;

  const out = new Map<number, number>();
  for (const g of groups) {
    const members = assets.flatMap((a, i) =>
      g.sleeves.includes(a.sleeve) ? [{ a, bps: step(bps[i]! + 0.5, Math.floor) }] : [],
    );
    trimTilts(members, g.total, spec);
    const others = members.filter((x) => x.a.kind !== "anchor" && x.bps > 0);
    const left = g.total - others.reduce((s, x) => s + x.bps, 0);
    const anchor = members.find((x) => x.a.kind === "anchor");
    if (left < 0 || (!anchor && left !== 0)) return null;
    for (const x of others) out.set(x.a.listingId, x.bps);
    if (anchor && left > 0) out.set(anchor.a.listingId, left);
  }
  return out;
}

/** Annual utility of a mix: expected excess return minus the price of its risk. */
export function utility(
  weights: readonly number[],
  model: { cov: Matrix; returns: readonly number[]; riskAversion: number },
): number {
  return dot(model.returns, weights) - (model.riskAversion / 2) * quadratic(model.cov, weights);
}
