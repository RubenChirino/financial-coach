import type { Baseline } from "../baseline";
import { largestRemainder } from "../orders";
import { cleanText } from "../text";
import {
  bandBreaks,
  emptyWeights,
  MAX_SATELLITE_HOLDINGS,
  type SleeveWeights,
  type TierSpec,
} from "../tiers";
import { BPS, type RecOrigin, type Sleeve, type Tier } from "../types";
import type { Candidate, CandidateSource } from "./candidates";
import type { AnalysisAnswer } from "./schema";
import { DEFAULT_STATS, isStatKey, type StatValue, statValues } from "./stat-keys";

/**
 * Code's check of a model answer. Pure.
 *
 * Accepted only when it uses candidate symbols, keeps one anchor fund per
 * core sleeve (the baseline's exposure), stays within the tilt and
 * satellite rules, sums to about 100% and keeps every band. Then it is
 * scaled to exactly 10,000 bps, per-holding caps are clamped (the excess
 * goes to the core equity anchor), and the cited stat keys and headline ids
 * are resolved to the values
 * and links code holds. Anything else comes back as issues, worded for a
 * repair request.
 */

export const CASH_SYMBOL = "CASH";
export const MAX_REASON_CHARS = 500;
export const MAX_SUMMARY_CHARS = 1_200;
export const MAX_CONTINUITY_CHARS = 600;
const MAX_STATS_PER_HOLDING = 6;
const MAX_SOURCES_PER_HOLDING = 4;
/** Weights may sum to 95–105% before they are scaled to exactly 100%. */
const SUM_TOLERANCE_PCT = 5;
/** An unknown symbol at or above this weight (percent) asks for a repair; a smaller one is dropped. */
const UNKNOWN_REPAIR_PCT = 1;

export type IssueCode =
  | "invalid_answer"
  | "unknown_symbol"
  | "weights_sum"
  | "core_missing"
  | "core_extra"
  | "satellite_not_allowed"
  | "too_many_satellites"
  | "too_many_tilts"
  | "tilt_share"
  | "band";

export interface Issue {
  code: IssueCode;
  /** English, for the repair prompt. */
  detail: string;
}

export interface ResolvedSource {
  id: string;
  title: string;
  url: string;
  publisher: string | null;
  publishedAt: number;
}

export type NoteCode = "dropped_symbol" | "negative_weight" | "clamped_cap" | "dropped_citation";

export interface ValidationNote {
  code: NoteCode;
  symbol?: string;
}

export interface PlanHolding {
  listingId: number;
  securityId: number;
  symbol: string;
  sleeve: Sleeve;
  weightBps: number;
  /** The baseline fund this replaces in its sleeve; null for the baseline's own and satellites. */
  replacesListingId: number | null;
  reason: string | null;
  stats: StatValue[];
  sources: ResolvedSource[];
}

export interface TierPlan {
  tier: Tier;
  origin: RecOrigin;
  holdings: PlanHolding[];
  /** Money kept uninvested. */
  cashBps: number;
  summary: string | null;
  continuity: string | null;
}

export function planWeights(plan: Pick<TierPlan, "holdings" | "cashBps">): SleeveWeights {
  const w = emptyWeights();
  for (const h of plan.holdings) w[h.sleeve] += h.weightBps;
  w.cash += plan.cashBps;
  return w;
}

const pct = (bps: number) => `${Number((bps / 100).toFixed(1))}%`;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** The baseline as a plan: what is recommended without a model. */
export function baselinePlan(
  baseline: Baseline,
  sources: ReadonlyMap<number, Pick<CandidateSource, "stats" | "beta">>,
): TierPlan {
  const holdings: PlanHolding[] = [];
  let cashBps = 0;
  for (const line of baseline.lines) {
    const pick = line.pick;
    if (!pick) {
      cashBps += line.weightBps;
      continue;
    }
    const data = sources.get(pick.item.listingId);
    const stats = statValues(data?.stats ?? null, {
      terBps: pick.item.terBps,
      beta: data?.beta ?? null,
    }).filter((s) => DEFAULT_STATS.includes(s.key));
    holdings.push({
      listingId: pick.item.listingId,
      securityId: pick.item.securityId,
      symbol: pick.item.symbol,
      sleeve: line.sleeve,
      weightBps: line.weightBps,
      replacesListingId: null,
      reason: null,
      stats,
      sources: [],
    });
  }
  return {
    tier: baseline.tier,
    origin: "baseline",
    holdings,
    cashBps,
    summary: null,
    continuity: null,
  };
}

export interface ValidateContext {
  spec: TierSpec;
  candidates: readonly Candidate[];
  baseline: Baseline;
  /** Headline ids shown in the prompt ("N3") and what they stand for. */
  headlines: ReadonlyMap<string, ResolvedSource>;
}

export type ValidationResult =
  | { ok: true; plan: TierPlan; notes: ValidationNote[] }
  | { ok: false; issues: Issue[]; notes: ValidationNote[] };

interface Picked {
  candidate: Candidate;
  weight: number;
  reason: string;
  stats: string[];
  sources: string[];
}

function collect(
  answer: AnalysisAnswer,
  ctx: ValidateContext,
  issues: Issue[],
  notes: ValidationNote[],
) {
  const bySymbol = new Map(ctx.candidates.map((c) => [c.symbol.toUpperCase(), c]));
  const picked = new Map<number, Picked>();
  let cash = 0;
  for (const h of answer.holdings) {
    const symbol = h.symbol.trim().toUpperCase();
    let weight = Number.isFinite(h.weight) ? h.weight : 0;
    if (weight < 0) {
      notes.push({ code: "negative_weight", symbol: cleanText(symbol, 24) });
      weight = 0;
    }
    if (symbol === CASH_SYMBOL) {
      cash += weight;
      continue;
    }
    const candidate = bySymbol.get(symbol);
    if (!candidate) {
      const shown = cleanText(h.symbol, 24);
      if (weight >= UNKNOWN_REPAIR_PCT) {
        issues.push({
          code: "unknown_symbol",
          detail: `${shown} is not in CANDIDATES. Use only listed symbols, or CASH.`,
        });
      } else {
        notes.push({ code: "dropped_symbol", symbol: shown });
      }
      continue;
    }
    const prev = picked.get(candidate.listingId);
    if (prev) {
      prev.weight += weight;
      prev.stats.push(...h.stats);
      prev.sources.push(...h.sources);
    } else {
      picked.set(candidate.listingId, {
        candidate,
        weight,
        reason: h.reason,
        stats: [...h.stats],
        sources: [...h.sources],
      });
    }
  }
  return { cash, held: [...picked.values()].filter((p) => p.weight > 0) };
}

const isSatellite = (kind: Candidate["kind"]) => kind === "stock" || kind === "thematic";

function structureIssues(held: readonly Picked[], ctx: ValidateContext): Issue[] {
  const issues: Issue[] = [];
  for (const line of ctx.baseline.lines) {
    if (!line.pick) continue;
    const inSleeve = held.filter(
      (p) => p.candidate.kind === "core" && p.candidate.sleeve === line.sleeve,
    );
    if (inSleeve.length === 0) {
      issues.push({
        code: "core_missing",
        detail: `${line.sleeve} needs exactly one fund; the baseline holds ${line.pick.item.symbol}.`,
      });
    } else if (inSleeve.length > 1) {
      issues.push({
        code: "core_extra",
        detail: `${line.sleeve} holds ${inSleeve.map((p) => p.candidate.symbol).join(", ")}; keep exactly one.`,
      });
    }
  }
  const tiltCount = (sleeve: Sleeve) =>
    held.filter((p) => p.candidate.kind === "tilt" && p.candidate.sleeve === sleeve).length;
  const limits = [
    ["core_equity", ctx.spec.tilts.equityFunds],
    ["fixed_income", ctx.spec.tilts.bondFunds],
  ] as const;
  for (const [sleeve, max] of limits) {
    const n = tiltCount(sleeve);
    if (n > max) {
      issues.push({
        code: "too_many_tilts",
        detail: `${sleeve} holds ${n} tilt funds; at most ${max}.`,
      });
    }
  }
  const satellites = held.filter((p) => isSatellite(p.candidate.kind));
  if (satellites.length > 0 && ctx.spec.satellite.max === 0) {
    issues.push({
      code: "satellite_not_allowed",
      detail: "This tier has no satellite: hold only the core funds and CASH.",
    });
  }
  if (satellites.length > MAX_SATELLITE_HOLDINGS) {
    issues.push({
      code: "too_many_satellites",
      detail: `There are ${satellites.length} satellite holdings; at most ${MAX_SATELLITE_HOLDINGS}.`,
    });
  }
  return issues;
}

function resolveStats(keys: readonly string[], c: Candidate, notes: ValidationNote[]): StatValue[] {
  const available = statValues(c.stats, {
    terBps: c.terBps,
    beta: c.beta,
    fundamentals: c.fundamentals,
  });
  const byKey = new Map(available.map((s) => [s.key as string, s]));
  const out: StatValue[] = [];
  for (const raw of keys) {
    const key = raw.trim();
    const stat = isStatKey(key) ? byKey.get(key) : undefined;
    if (!stat) {
      notes.push({ code: "dropped_citation", symbol: c.symbol });
      continue;
    }
    if (!out.includes(stat) && out.length < MAX_STATS_PER_HOLDING) out.push(stat);
  }
  return out.length > 0 ? out : available.filter((s) => DEFAULT_STATS.includes(s.key));
}

function resolveSources(
  ids: readonly string[],
  headlines: ReadonlyMap<string, ResolvedSource>,
  notes: ValidationNote[],
  symbol: string,
): ResolvedSource[] {
  const out: ResolvedSource[] = [];
  for (const raw of ids) {
    const source = headlines.get(raw.trim().toUpperCase());
    if (!source) {
      notes.push({ code: "dropped_citation", symbol });
      continue;
    }
    if (!out.includes(source) && out.length < MAX_SOURCES_PER_HOLDING) out.push(source);
  }
  return out;
}

interface Weighted {
  p: Picked;
  bps: number;
}

/**
 * Scales the weights to exactly 10,000 whole bps, then clamps per-holding
 * caps; a clamp's excess goes to the core equity fund (cash without one).
 */
function scaleAndClamp(
  cash: number,
  held: readonly Picked[],
  spec: TierSpec,
  notes: ValidationNote[],
): { cashBps: number; weighted: Weighted[] } {
  const parts = largestRemainder(BPS, [cash, ...held.map((p) => p.weight)]);
  let cashBps = parts[0] ?? 0;
  const weighted = held.map((p, i) => ({ p, bps: parts[i + 1] ?? 0 }));
  const anchor = weighted.find(
    (w) => w.p.candidate.kind === "core" && w.p.candidate.sleeve === "core_equity",
  );
  for (const w of weighted) {
    const c = w.p.candidate;
    const kind = c.kind;
    if (kind === "core" || (kind === "tilt" && c.sleeve !== "core_equity")) continue;
    const cap =
      kind === "tilt"
        ? spec.tilts.equityMaxBps
        : ((kind === "stock" ? spec.caps.stock : spec.caps.thematic) ?? 0);
    if (w.bps <= cap) continue;
    const excess = w.bps - cap;
    w.bps = cap;
    if (anchor) anchor.bps += excess;
    else cashBps += excess;
    notes.push({ code: "clamped_cap", symbol: w.p.candidate.symbol });
  }
  return { cashBps, weighted };
}

/** The anchor's share of core equity, and a fixed-income tilt's share of its sleeve. */
function tiltShareIssues(spec: TierSpec, weighted: readonly Weighted[]): Issue[] {
  const issues: Issue[] = [];
  const inSleeve = (sleeve: Sleeve, kind: Candidate["kind"]) =>
    weighted
      .filter((w) => w.p.candidate.sleeve === sleeve && w.p.candidate.kind === kind)
      .reduce((s, w) => s + w.bps, 0);
  const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * BPS : 0);

  const eqAnchor = inSleeve("core_equity", "core");
  const eqTilts = inSleeve("core_equity", "tilt");
  if (eqTilts > 0 && share(eqAnchor, eqAnchor + eqTilts) < spec.tilts.anchorMinShare) {
    issues.push({
      code: "tilt_share",
      detail: `The core_equity anchor holds ${pct(share(eqAnchor, eqAnchor + eqTilts))} of the sleeve; it must keep at least ${pct(spec.tilts.anchorMinShare)}.`,
    });
  }
  const fiAnchor = inSleeve("fixed_income", "core");
  const fiTilts = inSleeve("fixed_income", "tilt");
  if (fiTilts > 0 && share(fiTilts, fiAnchor + fiTilts) > spec.tilts.bondMaxShare) {
    issues.push({
      code: "tilt_share",
      detail: `The fixed_income tilt holds ${pct(share(fiTilts, fiAnchor + fiTilts))} of the sleeve; at most ${pct(spec.tilts.bondMaxShare)}.`,
    });
  }
  return issues;
}

function bandIssues(spec: TierSpec, weighted: readonly Weighted[], cashBps: number): Issue[] {
  const weights = emptyWeights();
  for (const w of weighted) weights[w.p.candidate.sleeve] += w.bps;
  weights.cash += cashBps;
  return bandBreaks(spec, weights).map((b) => ({
    code: "band" as const,
    detail: `${b.group} is ${pct(b.value)}; it must be between ${pct(b.min)} and ${pct(b.max)}.`,
  }));
}

function toHoldings(
  weighted: readonly Weighted[],
  ctx: ValidateContext,
  notes: ValidationNote[],
): PlanHolding[] {
  const baselineBySleeve = new Map<Sleeve, number>();
  for (const line of ctx.baseline.lines) {
    if (line.pick) baselineBySleeve.set(line.sleeve, line.pick.item.listingId);
  }
  return weighted
    .filter((w) => w.bps > 0)
    .map(({ p, bps }): PlanHolding => {
      const c = p.candidate;
      const baselineId = c.kind === "core" ? baselineBySleeve.get(c.sleeve) : undefined;
      return {
        listingId: c.listingId,
        securityId: c.securityId,
        symbol: c.symbol,
        sleeve: c.sleeve,
        weightBps: bps,
        replacesListingId:
          baselineId !== undefined && baselineId !== c.listingId ? baselineId : null,
        reason: cleanText(p.reason, MAX_REASON_CHARS) || null,
        stats: resolveStats(p.stats, c, notes),
        sources: resolveSources(p.sources, ctx.headlines, notes, c.symbol),
      };
    });
}

export function validateAnswer(answer: AnalysisAnswer, ctx: ValidateContext): ValidationResult {
  const issues: Issue[] = [];
  const notes: ValidationNote[] = [];
  const { cash, held } = collect(answer, ctx, issues, notes);
  const total = cash + held.reduce((s, p) => s + p.weight, 0);
  if (Math.abs(total - 100) > SUM_TOLERANCE_PCT) {
    issues.push({
      code: "weights_sum",
      detail: `The weights sum to ${round1(total)}%. They must sum to 100%, CASH included.`,
    });
  }
  issues.push(...structureIssues(held, ctx));
  if (issues.length > 0) return { ok: false, issues, notes };

  const { cashBps, weighted } = scaleAndClamp(cash, held, ctx.spec, notes);
  const bands = [
    ...tiltShareIssues(ctx.spec, weighted),
    ...bandIssues(ctx.spec, weighted, cashBps),
  ];
  if (bands.length > 0) return { ok: false, issues: bands, notes };
  return {
    ok: true,
    notes,
    plan: {
      tier: ctx.baseline.tier,
      origin: "llm",
      holdings: toHoldings(weighted, ctx, notes),
      cashBps,
      summary: cleanText(answer.summary, MAX_SUMMARY_CHARS) || null,
      continuity: cleanText(answer.continuity, MAX_CONTINUITY_CHARS) || null,
    },
  };
}
