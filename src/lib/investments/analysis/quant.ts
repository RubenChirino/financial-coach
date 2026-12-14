import type { Baseline } from "../baseline";
import { bondReturnPct, type Cma } from "../cma";
import type { MacroSnapshot } from "../macro/lines";
import type { MemoryEvent } from "../memory-digest";
import { bandBreaks, TIER_SPECS, type TierSpec } from "../tiers";
import { BPS, type Sleeve, type Tier } from "../types";
import type { Candidate, CandidateSource } from "./candidates";
import type { CostOf } from "./costs";
import { FACTORS, type Factor, type FactorScores, leadingFactors } from "./factors";
import { type Matrix, quadratic } from "./linalg";
import { clamp, type Rating } from "./opinions";
import {
  type Asset,
  impliedReturns,
  optimize,
  posteriorReturns,
  utility,
  type View,
} from "./optimize";
import {
  coverable,
  type MixRisk,
  mixRisk,
  shrunkCovariance,
  type WeeklyLevels,
  weeklyReturns,
} from "./risk";
import { DEFAULT_STATS, statValues } from "./stat-keys";
import { type PlanHolding, planWeights, type TierPlan } from "./validate";

/**
 * The quant plan: one tier's candidates through the risk model, the views and
 * the optimizer. Pure: no model is called here.
 *
 * It starts from the rules-based baseline and departs from it only where a
 * view says so. Three kinds of view exist today:
 *  - factor: the composite score against peers, turned into an expected
 *    return by the usual rule of thumb (information coefficient × the part of
 *    the volatility its anchor doesn't explain × score);
 *  - carry: what a bond fund's yield says against the bond anchor's;
 *  - ai: what the model's research concluded (`opinions.ts`), when it ran.
 *    It read the same scores the factor view uses, so it counts for less.
 * All are weak evidence and are treated as such. Nothing here takes a view
 * on equities against bonds: that stays the tier's decision.
 *
 * When the data can't support it (no year of common weeks, a sleeve without a
 * fund) there is no quant plan and the baseline stands.
 */

/**
 * How well a score of one standard deviation is assumed to rank next year's
 * returns (a correlation). 0.05 is what a decent signal manages.
 */
export const INFORMATION_COEFFICIENT = 0.05;
/** No score may claim more than this a year. */
const MAX_FACTOR_EXCESS = 0.04;
const FACTOR_CONFIDENCE = 0.5;
const CARRY_CONFIDENCE = 0.25;
/**
 * How much of a factor score's worth a point of the model's view gets at
 * most. Its record decides what it keeps of it (`calibration.ts`).
 */
export const AI_CALIBRATION = 0.5;
const MAX_AI_EXCESS = 0.02;
const AI_CONFIDENCE = 0.4;
/** A tilt or satellite must promise more than this a year to earn a line. */
const LINE_HURDLE = 0.0005;
/** One-time costs are spread over this many years. */
export const COST_YEARS = 3;
const RISK_AVERSION = { min: 2, max: 10 };
/** A dismissed fund or stock isn't brought back by the optimizer for this long. */
export const DISMISSED_DAYS = 90;
const DAY_MS = 86_400_000;

/** What code knows about a line beyond its statistics; stored with the recommendation. */
export interface QuantLine {
  /** Composite factor score against its peers; null for anchors and without data. */
  score: number | null;
  /** The factors behind it, strongest first. */
  factors: Factor[];
  /** Each factor's own score, in standard deviations from its peers; only those that count. */
  z: Partial<Record<Factor, number>>;
  /** What the model made of it, whatever the optimizer did with that; null when it wasn't asked. */
  ai: Rating | null;
  /** Share of the plan's risk it brings (0.1 = 10%). */
  riskShare: number | null;
}

export interface QuantModel {
  ids: number[];
  cov: Matrix;
  /** Expected annual excess return over cash, per instrument. */
  returns: number[];
  riskAversion: number;
  shrinkage: number;
  observations: number;
  views: View[];
}

export interface QuantInput {
  tier: Tier;
  baseline: Baseline;
  candidates: readonly Candidate[];
  /** Listings of the current plan: kept in the risk model so the two can be compared. */
  current: readonly number[];
  weekly: ReadonlyMap<number, WeeklyLevels>;
  cma: Cma;
  macro: MacroSnapshot;
  costOf: CostOf;
  allowSells: boolean;
  /** Symbols the investor dismissed lately (`dismissedSymbols`). */
  dismissed: ReadonlySet<string>;
  /** The model's ratings by listing; unset when no model took part. */
  ratings?: ReadonlyMap<number, Rating>;
  /** 0–1: what those ratings keep of their weight, from their record (1 until it is known). */
  calibration?: number;
}

export interface QuantResult {
  model: QuantModel;
  /** Null when no weights satisfy the tier's limits. */
  plan: TierPlan | null;
}

/** Symbols dismissed in a tier in the last `DISMISSED_DAYS` and not bought since. */
export function dismissedSymbols(
  events: readonly MemoryEvent[],
  tier: Tier,
  now: number,
): Set<string> {
  const out = new Set<string>();
  const bought = new Set<string>();
  // Newest first: a later purchase outweighs an older dismissal.
  for (const e of events) {
    if (!e.symbol || now - e.at > DISMISSED_DAYS * DAY_MS) continue;
    if (e.kind === "bought" || e.kind === "rec_accepted") bought.add(e.symbol);
    const here = e.tier === null || e.tier === tier;
    if (e.kind === "rec_dismissed" && here && !bought.has(e.symbol)) out.add(e.symbol);
  }
  return out;
}

const isSatellite = (c: Candidate) => c.kind === "stock" || c.kind === "thematic";

function capOf(c: Candidate, spec: TierSpec): number {
  if (c.kind === "core") return c.baseline ? 1 : 0;
  if (c.kind === "stock") return (spec.caps.stock ?? 0) / BPS;
  if (c.kind === "thematic") return (spec.caps.thematic ?? 0) / BPS;
  if (c.sleeve === "core_equity") return spec.tilts.equityMaxBps / BPS;
  return ((spec.tilts.bondMaxShare / BPS) * spec.fixedIncome.max) / BPS;
}

function assetOf(c: Candidate, target: number, input: QuantInput): Asset {
  const spec = TIER_SPECS[input.tier];
  const usable = c.kind === "core" || (c.fresh !== false && !input.dismissed.has(c.symbol));
  const cost = input.costOf(c);
  // Only a sale that may be suggested can cost anything; new money goes where the plan says.
  const weight = input.allowSells ? cost.weight : 0;
  return {
    listingId: c.listingId,
    sleeve: c.sleeve as Asset["sleeve"],
    kind: isSatellite(c) ? "satellite" : c.kind === "tilt" ? "tilt" : "anchor",
    target,
    cap: usable ? capOf(c, spec) : 0,
    held: {
      weight,
      buyCost: c.kind === "core" ? 0 : LINE_HURDLE,
      sellCost: weight > 0 ? (2 * cost.feeRate + cost.taxRate) / COST_YEARS : 0,
    },
  };
}

/**
 * Risk aversion such that the tier's own mix earns, at today's assumptions,
 * what its risk asks for. Bounded, so odd assumptions can't turn it upside down.
 */
export function riskAversionOf(baseline: Baseline, cma: Cma, variance: number): number {
  const cash = cma.sleeves.cash.returnBps;
  const excess = baseline.lines.reduce(
    (s, l) => s + (l.weightBps / BPS) * ((cma.sleeves[l.sleeve].returnBps - cash) / BPS),
    0,
  );
  const implied = variance > 0 ? excess / variance : RISK_AVERSION.min;
  return Math.min(RISK_AVERSION.max, Math.max(RISK_AVERSION.min, implied));
}

interface Pair {
  candidate: Candidate;
  anchor: Candidate;
  beta: number;
  /** Annual volatility the anchor doesn't explain. */
  residual: number;
  /** What the prior implies for the fund beyond `beta` times the anchor. */
  implied: number;
}

function factorView(p: Pair): View | null {
  const scores = p.candidate.factors;
  if (!scores || scores.coverage === 0) return null;
  const raw = INFORMATION_COEFFICIENT * p.residual * scores.composite;
  return {
    source: "factor",
    listingId: p.candidate.listingId,
    versus: p.anchor.listingId,
    beta: p.beta,
    excess: clamp(raw, -MAX_FACTOR_EXCESS, MAX_FACTOR_EXCESS),
    confidence: FACTOR_CONFIDENCE * scores.coverage,
  };
}

/**
 * A poor record lowers both what the view promises and how sure it is. Lowering
 * only the first would leave a firm "no difference" that argues against the factors.
 */
function aiView(p: Pair, rating: Rating | undefined, calibration = 1): View | null {
  if (!rating || rating.view === 0 || !(rating.confidence > 0) || !(calibration > 0)) return null;
  const raw = AI_CALIBRATION * calibration * INFORMATION_COEFFICIENT * p.residual * rating.view;
  return {
    source: "ai",
    listingId: p.candidate.listingId,
    versus: p.anchor.listingId,
    beta: p.beta,
    excess: clamp(raw, -MAX_AI_EXCESS, MAX_AI_EXCESS),
    confidence: AI_CONFIDENCE * calibration * Math.min(1, rating.confidence),
  };
}

function carryView(p: Pair, macro: MacroSnapshot, cash: number): View | null {
  if (p.candidate.sleeve !== "fixed_income") return null;
  const own = bondReturnPct(p.candidate.exposure ?? "", macro);
  const anchor = bondReturnPct(p.anchor.exposure ?? "", macro);
  if (own === null || anchor === null) return null;
  const excess = own / 100 - cash - p.beta * (anchor / 100 - cash) - p.implied;
  return {
    source: "carry",
    listingId: p.candidate.listingId,
    versus: p.anchor.listingId,
    beta: p.beta,
    excess,
    confidence: CARRY_CONFIDENCE,
  };
}

/** Views on every tilt and satellite in the model, against its sleeve's anchor. */
function viewsFor(
  input: QuantInput,
  inModel: readonly Candidate[],
  cov: Matrix,
  prior: readonly number[],
  ids: readonly number[],
): View[] {
  const anchors = new Map<Sleeve, Candidate>();
  for (const c of inModel) if (c.kind === "core" && c.baseline) anchors.set(c.sleeve, c);
  const cash = input.cma.sleeves.cash.returnBps / BPS;
  const views: View[] = [];
  for (const candidate of inModel) {
    if (candidate.kind === "core") continue;
    const anchor = anchors.get(isSatellite(candidate) ? "core_equity" : candidate.sleeve);
    if (!anchor) continue;
    const i = ids.indexOf(candidate.listingId);
    const j = ids.indexOf(anchor.listingId);
    const beta = cov[i]![j]! / cov[j]![j]!;
    const pair: Pair = {
      candidate,
      anchor,
      beta,
      residual: Math.sqrt(Math.max(0, cov[i]![i]! - beta * cov[i]![j]!)),
      implied: prior[i]! - beta * prior[j]!,
    };
    const own = [
      factorView(pair),
      carryView(pair, input.macro, cash),
      aiView(pair, input.ratings?.get(candidate.listingId), input.calibration),
    ];
    for (const v of own) if (v) views.push(v);
  }
  return views;
}

function toPlan(
  input: QuantInput,
  inModel: readonly Candidate[],
  weights: ReadonlyMap<number, number>,
): TierPlan | null {
  const holdings = inModel.flatMap((c): PlanHolding[] => {
    const weightBps = weights.get(c.listingId) ?? 0;
    if (weightBps <= 0) return [];
    return [
      {
        listingId: c.listingId,
        securityId: c.securityId,
        symbol: c.symbol,
        sleeve: c.sleeve,
        weightBps,
        replacesListingId: null,
        reason: null,
        stats: statValues(c.stats, { terBps: c.terBps, beta: c.beta }).filter((s) =>
          DEFAULT_STATS.includes(s.key),
        ),
        sources: [],
      },
    ];
  });
  const plan: TierPlan = {
    tier: input.tier,
    origin: "quant",
    holdings,
    cashBps: BPS - holdings.reduce((s, h) => s + h.weightBps, 0),
    summary: null,
    continuity: null,
  };
  return bandBreaks(TIER_SPECS[input.tier], planWeights(plan)).length === 0 ? plan : null;
}

/** The tier's risk model and quant plan; null without enough common history. */
export function buildQuant(input: QuantInput): QuantResult | null {
  const { baseline, candidates, weekly } = input;
  const targets = new Map<number, number>();
  for (const l of baseline.lines) if (l.pick) targets.set(l.pick.item.listingId, l.weightBps / BPS);
  const required = [...targets.keys()];
  const ids = coverable(
    required,
    [...candidates.map((c) => c.listingId), ...input.current],
    weekly,
  );
  if (!ids) return null;
  const levels = ids.map((id) => weekly.get(id) as WeeklyLevels);
  const { matrix: cov, shrinkage, observations } = shrunkCovariance(weeklyReturns(levels, 156));
  const target = ids.map((id) => targets.get(id) ?? 0);
  const riskAversion = riskAversionOf(baseline, input.cma, quadratic(cov, target));
  const prior = impliedReturns(cov, target, riskAversion);
  const inModel = candidates.filter((c) => ids.includes(c.listingId));
  const views = viewsFor(input, inModel, cov, prior, ids);
  const index = new Map(ids.map((id, i) => [id, i]));
  const returns = posteriorReturns(cov, prior, views, index);
  const model = { ids, cov, returns, riskAversion, shrinkage, observations, views };
  if (baseline.missing.length > 0) return { model, plan: null };

  const at = inModel.map((c) => index.get(c.listingId) as number);
  const weights = optimize({
    assets: inModel.map((c, k) => assetOf(c, target[at[k]!]!, input)),
    cov: at.map((i) => at.map((j) => cov[i]![j]!)),
    returns: at.map((i) => returns[i]!),
    riskAversion,
    spec: TIER_SPECS[input.tier],
  });
  return { model, plan: weights ? toPlan(input, inModel, weights) : null };
}

/** The plan's risk from the model and the weekly history; null when a line isn't covered. */
export function planRisk(
  plan: Pick<TierPlan, "holdings">,
  model: QuantModel,
  weekly: ReadonlyMap<number, WeeklyLevels>,
): MixRisk | null {
  return mixRisk(
    plan.holdings.map((h) => ({ listingId: h.listingId, weight: h.weightBps / BPS })),
    model,
    weekly,
  );
}

const round2 = (v: number) => Math.round(v * 100) / 100;

function shownScores(scores: FactorScores): QuantLine["z"] {
  return Object.fromEntries(
    FACTORS.flatMap((f) => {
      const z = scores.z[f];
      return z === null ? [] : [[f, round2(z)]];
    }),
  );
}

/** What the card and the stored row say about each line of a plan. */
export function quantLines(
  plan: Pick<TierPlan, "holdings">,
  risk: MixRisk | null,
  sourceOf: (listingId: number) => Pick<CandidateSource, "factors"> | undefined,
  baselineIds: ReadonlySet<number>,
  opinions: ReadonlyMap<number, Rating> = new Map(),
): Map<number, QuantLine> {
  const shares = new Map(risk?.lines.map((l) => [l.listingId, l.riskShare]));
  return new Map(
    plan.holdings.map((h) => {
      const scores = baselineIds.has(h.listingId) ? null : sourceOf(h.listingId)?.factors;
      const usable = scores && scores.coverage > 0 ? scores : null;
      return [
        h.listingId,
        {
          score: usable?.composite ?? null,
          factors: usable ? leadingFactors(usable) : [],
          z: usable ? shownScores(usable) : {},
          ai: baselineIds.has(h.listingId) ? null : (opinions.get(h.listingId) ?? null),
          riskShare: shares.get(h.listingId) ?? null,
        },
      ];
    }),
  );
}

export interface SwitchValue {
  /** Expected utility the new plan adds over `COST_YEARS`, in bps of the portfolio. */
  gainBps: number;
  /** One-time cost of moving from the current plan to it, in bps of the portfolio. */
  costBps: number;
}

interface Weighted {
  listingId: number;
  weightBps: number;
}

/**
 * Whether the new plan is worth the change: its extra expected utility
 * against the fees of the turnover and the tax on what would be sold. Null
 * when the risk model doesn't cover every line of both plans.
 */
export function switchValue(
  current: readonly Weighted[],
  next: readonly Weighted[],
  model: QuantModel,
  costOf: (listingId: number) => { buyRate: number; sellRate: number },
): SwitchValue | null {
  const vector = (rows: readonly Weighted[]): number[] | null => {
    const w = new Array<number>(model.ids.length).fill(0);
    for (const r of rows) {
      const i = model.ids.indexOf(r.listingId);
      if (i < 0) return null;
      w[i] = w[i]! + r.weightBps / BPS;
    }
    return w;
  };
  const before = vector(current);
  const after = vector(next);
  if (!before || !after) return null;
  let cost = 0;
  model.ids.forEach((id, i) => {
    const moved = after[i]! - before[i]!;
    const { buyRate, sellRate } = costOf(id);
    cost += moved > 0 ? moved * buyRate : -moved * sellRate;
  });
  const gain = (utility(after, model) - utility(before, model)) * COST_YEARS;
  return { gainBps: gain * BPS, costBps: cost * BPS };
}
