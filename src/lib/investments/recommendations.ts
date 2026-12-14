import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { investAnalyses, users } from "@/db/schema";
import { consentCovers, resolveProvider } from "@/lib/llm/provider";
import { type CurrentRecRow, currentPlanRows } from "./analysis/current";
import { FACTORS, type Factor } from "./analysis/factors";
import { baselineItems } from "./analysis/freshness";
import { type AnalysisInputs, loadAnalysisInputs, type UniverseListing } from "./analysis/inputs";
import { clamp, MAX_VIEW } from "./analysis/opinions";
import { netOrders, ordersFor, planLines } from "./analysis/plans";
import type { QuantLine } from "./analysis/quant";
import { type AnalysisStep, analysisStep, STALE_RUN_MS } from "./analysis/run";
import { currentWeights } from "./analysis/stability";
import { isStatKey, type StatValue } from "./analysis/stat-keys";
import { isRecord, jsonPart, parseJson } from "./analysis/stored-json";
import { baselinePlan, type PlanHolding, type ResolvedSource } from "./analysis/validate";
import {
  type Baseline,
  buildBaseline,
  CORE_SLEEVES,
  type CoreSleeve,
  type PickReason,
} from "./baseline";
import { assumptionsWithout, type Cma, liveReturns, type SleeveAssumption } from "./cma";
import { type BriefView, type PlanChange, parseBrief, parseChange } from "./last-run";
import { sizingSettingsOf } from "./money";
import type { DropReason, OrderRules } from "./orders";
import type { PortfolioView } from "./portfolio";
import { type Projection, project } from "./projection";
import { safeHttpsUrl } from "./providers/rss";
import { loadHomeSeries } from "./series";
import type { Sizing } from "./sizing";
import { betaAndCorrelation, type SeriesStats, seriesStats } from "./stats";
import type { BuyabilityReason } from "./symbols";
import { type SleeveWeights, TIER_SPECS, type TierChoice } from "./tiers";
import {
  type AnalysisStatus,
  type AnalysisTrigger,
  type Distribution,
  type Horizon,
  type Jurisdiction,
  type RecOrigin,
  type RecStatus,
  type Sleeve,
  TIERS,
  type Tier,
  type Vehicle,
} from "./types";

/**
 * What the Recommendations tab shows, read fresh on every request.
 *
 * A tier shows its current plan (the rows of the latest analysis that wrote
 * recommendations for it) or, before any analysis, a live preview of the
 * rules-based baseline. Orders and projections are always recomputed from
 * today's holdings, prices and money: the order snapshot stored with each
 * recommendation records what was advised, not what to do now. Dismissed
 * lines, and lines whose instrument can no longer be recommended, stay
 * visible but count as cash.
 */

export interface RecLine {
  /** Null for a preview line: no analysis has run for the tier yet. */
  id: number | null;
  status: RecStatus | "preview";
  listingId: number;
  securityId: number;
  symbol: string;
  name: string;
  vehicle: Vehicle;
  isin: string | null;
  quoteCurrency: string;
  distribution: Distribution | null;
  terBps: number | null;
  sleeve: Sleeve;
  weightBps: number;
  origin: RecOrigin;
  /** The baseline fund this one replaced in its sleeve ("changed vs baseline"). */
  replaces: { listingId: number; symbol: string } | null;
  horizon: Horizon;
  rationale: string | null;
  pick: PickReason[];
  /** The optimizer's view of the line; null for previews and older analyses. */
  quant: QuantLine | null;
  stats: StatValue[];
  sources: ResolvedSource[];
  /** Today's order for the line (a sell is negative), in home-currency cents. */
  targetCents: number;
  currentCents: number;
  orderCents: number;
  orderUnitsE8: number;
  dropped: DropReason | null;
  unitPriceCents: number | null;
  /** Latest price in the quote currency, and its day. */
  price: number | null;
  priceDay: string | null;
  priceAtRec: number | null;
  /** Price change since the recommendation, in the quote currency. */
  changeSinceRec: number | null;
  held: boolean;
  /** Why the instrument can't be recommended any more; the next analysis replaces it. */
  blocked: BuyabilityReason | null;
  /** Counted in today's orders: not dismissed and still recommendable. */
  inPlan: boolean;
}

export interface OrderLineView {
  listingId: number;
  targetCents: number;
  currentCents: number;
  orderCents: number;
  orderUnitsE8: number;
  dropped: DropReason | null;
}

export interface TierOrders {
  newMoneyCents: number;
  totalCents: number;
  currentCents: number;
  buysCents: number;
  sellsCents: number;
  /** Budget left as cash: the cash sleeve, change from whole units and dropped orders. */
  cashCents: number;
  /** Holdings no line covers. */
  outsidePlanCents: number;
  lines: OrderLineView[];
  sells: { listingId: number; symbol: string; unitsE8: number; cents: number }[];
}

export interface TierProjection extends Projection {
  startCents: number;
  monthlyCents: number;
  /** No money in or coming: projected for an example amount instead. */
  illustrative: boolean;
  /** Where the expected returns come from, and the day of the rates used. */
  assumptions: Pick<Cma, "source" | "asOf" | "liveAsOf">;
}

/**
 * Why a tier's explanation is missing. `interrupted`: the model stopped
 * answering, or its quota ran out, partway through the run.
 */
export type ModelNote = "prompt_too_long" | "invalid_answer" | "interrupted";

/**
 * What the AI model had to do with a plan. `weights` is only for plans from
 * before code took the weights over: then the model set them itself.
 */
export type AiRole = "views" | "words" | "weights";

export interface TierView {
  tier: Tier;
  source: "saved" | "preview";
  analysisId: number | null;
  savedAt: number | null;
  origin: RecOrigin;
  /** Null when no model took part in the plan shown. */
  aiRole: AiRole | null;
  summary: string | null;
  continuity: string | null;
  /** The last run used the model but this tier didn't get its checked explanation. */
  modelNote: ModelNote | null;
  /** What the last finished run did with this plan; null for previews and before it was recorded. */
  change: PlanChange | null;
  lines: RecLine[];
  /** The plan as recommended, dismissed lines included; what the lines leave is cash. */
  weights: SleeveWeights;
  /** Core sleeves with no instrument to recommend: their weight is kept as cash. */
  missing: CoreSleeve[];
  orders: TierOrders;
  projection: TierProjection;
}

export interface AnalysisSummary {
  id: number;
  status: AnalysisStatus;
  skipReason: string | null;
  trigger: AnalysisTrigger;
  provider: string | null;
  model: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  /** While running, the step it is on (when this process runs it). */
  step: AnalysisStep | null;
  /** How current the run's market data was; null for runs before it was recorded. */
  data: AnalysisData | null;
  /** What the model calls used; null when there were none or it wasn't recorded. */
  usage: AnalysisUsage | null;
}

export interface AnalysisUsage {
  calls: number;
  /** Read and written, in all. */
  tokens: number;
  /** An estimate from list prices; null when the model's price isn't known, 0 on a local model. */
  costUsd: number | null;
}

export interface AnalysisData {
  total: number;
  fresh: number;
  /** Symbols without a current price, left out of the candidates (at most 20). */
  stale: string[];
  /** Data provider calls the run spent, and the day's it left; null without a known quota. */
  calls: { used: number; left: number } | null;
}

export interface LlmState {
  provider: string;
  model: string;
  isLocal: boolean;
  consentNeeded: boolean;
}

export interface SizingSettingsView {
  preferredTier: Tier | null;
  emergencyMonthsOverride: number | null;
  maxDeployBps: number | null;
  monthlyContributionBps: number | null;
  /** As typed, in the home currency; null when not typed (or typed in a former one). */
  monthlyExpenseOverrideCents: number | null;
  monthlyIncomeOverrideCents: number | null;
  deployFixedCents: number | null;
  contributionFixedCents: number | null;
  allowSells: boolean;
}

export interface RecommendationsView {
  home: string;
  jurisdiction: Jurisdiction;
  tierChoice: TierChoice;
  hasProfile: boolean;
  sizing: Sizing;
  settings: SizingSettingsView;
  orderRules: OrderRules;
  holdingsValueCents: number;
  tiers: TierView[];
  lastAnalysis: AnalysisSummary | null;
  /** How the AI read the market in the last finished run; null when it didn't. */
  brief: { at: number | null; view: BriefView } | null;
  llm: LlmState;
  /** What an empty projection setting means today: current rates, or the defaults. */
  baseAssumptions: Record<Sleeve, SleeveAssumption>;
}

/** Projected for 10,000 of the home currency when there is no money to project. */
export const ILLUSTRATIVE_START_CENTS = 1_000_000;
const PROJECTION_SEED = 20_261_129;

// ---------------------------------------------------------------------------
// Stored JSON, read defensively
// ---------------------------------------------------------------------------

const PICK_REASONS: ReadonlySet<string> = new Set<PickReason>([
  "held",
  "accumulating",
  "home_currency",
  "lowest_ter",
  "ter_unknown",
]);
const MODEL_NOTES: Readonly<Record<string, ModelNote>> = {
  prompt_too_long: "prompt_too_long",
  invalid_answer: "invalid_answer",
  llm_unavailable: "interrupted",
  rateLimited: "interrupted",
  model_changed: "interrupted",
  out_of_time: "interrupted",
};

const textOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

const FACTOR_SET: ReadonlySet<string> = new Set(FACTORS);
const numberOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function parseQuantLine(raw: unknown): QuantLine | null {
  if (!isRecord(raw)) return null;
  return {
    score: numberOrNull(raw.score),
    factors: (Array.isArray(raw.factors) ? raw.factors : []).filter(
      (f): f is Factor => typeof f === "string" && FACTOR_SET.has(f),
    ),
    z: isRecord(raw.z) ? parseScores(raw.z) : {},
    ai: parseRating(raw.ai),
    riskShare: numberOrNull(raw.riskShare),
  };
}

function parseScores(raw: Record<string, unknown>): QuantLine["z"] {
  return Object.fromEntries(
    FACTORS.flatMap((f) => {
      const z = numberOrNull(raw[f]);
      return z === null ? [] : [[f, z]];
    }),
  );
}

function parseRating(raw: unknown): QuantLine["ai"] {
  if (!isRecord(raw)) return null;
  const view = numberOrNull(raw.view);
  const confidence = numberOrNull(raw.confidence);
  if (view === null || confidence === null) return null;
  return { view: clamp(view, -MAX_VIEW, MAX_VIEW), confidence: clamp(confidence, 0, 1) };
}

/** `key_stats_json`: the frozen stat values, the baseline's pick reasons and the optimizer's view. */
export function parseKeyStats(text: string | null): {
  stats: StatValue[];
  pick: PickReason[];
  quant: QuantLine | null;
} {
  const raw = parseJson(text);
  const stats: StatValue[] = [];
  const pick: PickReason[] = [];
  if (!isRecord(raw)) return { stats, pick, quant: null };
  for (const s of Array.isArray(raw.stats) ? raw.stats : []) {
    if (
      isRecord(s) &&
      typeof s.key === "string" &&
      isStatKey(s.key) &&
      typeof s.value === "number" &&
      Number.isFinite(s.value)
    ) {
      stats.push({ key: s.key, value: s.value });
    }
  }
  for (const p of Array.isArray(raw.pick) ? raw.pick : []) {
    if (typeof p === "string" && PICK_REASONS.has(p)) pick.push(p as PickReason);
  }
  return { stats, pick, quant: parseQuantLine(raw.quant) };
}

/** `sources_json`: headlines with https links only, since they become hrefs. */
export function parseSources(text: string | null): ResolvedSource[] {
  const raw = parseJson(text);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s): ResolvedSource[] => {
    if (!isRecord(s) || typeof s.title !== "string" || typeof s.url !== "string") return [];
    const url = safeHttpsUrl(s.url);
    if (!url) return [];
    return [
      {
        id: textOrNull(s.id) ?? url,
        title: s.title,
        url,
        publisher: textOrNull(s.publisher),
        publishedAt: typeof s.publishedAt === "number" ? s.publishedAt : 0,
      },
    ];
  });
}

/** `inputs_json.data`: the run's data completeness. */
export function parseAnalysisData(text: string | null): AnalysisData | null {
  const raw = parseJson(text);
  const data = isRecord(raw) ? raw.data : null;
  if (!isRecord(data)) return null;
  const { total, fresh } = data;
  if (typeof total !== "number" || typeof fresh !== "number" || total < 0 || fresh < 0) return null;
  const stale = (Array.isArray(data.stale) ? data.stale : [])
    .filter((s): s is string => typeof s === "string")
    .slice(0, 20);
  const [used, left] = [numberOrNull(data.callsUsed), numberOrNull(data.callsLeft)];
  const calls = used !== null && left !== null && used >= 0 && left >= 0 ? { used, left } : null;
  return { total, fresh: Math.min(fresh, total), stale, calls };
}

/** `usage_json`: the run's calls, tokens and estimated cost. */
export function parseUsage(text: string | null): AnalysisUsage | null {
  const raw = parseJson(text);
  if (!isRecord(raw)) return null;
  const [calls, input, output] = [raw.calls, raw.inputTokens, raw.outputTokens].map(numberOrNull);
  if (!calls || input == null || output == null) return null;
  return { calls, tokens: input + output, costUsd: numberOrNull(raw.costUsd) };
}

/** One tier's entry of an analysis' per-tier JSON column. */
function tierEntry(json: unknown, tier: Tier): Record<string, unknown> | null {
  if (!isRecord(json)) return null;
  const entry = json[tier];
  return isRecord(entry) ? entry : null;
}

// ---------------------------------------------------------------------------
// Lines, orders and projections
// ---------------------------------------------------------------------------

interface Ctx {
  inputs: AnalysisInputs;
  byId: Map<number, UniverseListing>;
  newMoneyCents: number;
}

const NO_ORDER = {
  targetCents: 0,
  currentCents: 0,
  orderCents: 0,
  orderUnitsE8: 0,
  dropped: null,
} as const;

function marketFields(u: UniverseListing | undefined) {
  return {
    distribution: u?.distribution ?? null,
    terBps: u?.terBps ?? null,
    unitPriceCents: u?.unitPriceCents ?? null,
    price: u?.price ?? null,
    priceDay: u?.priceDay ?? null,
    held: u?.held ?? false,
    blocked: u?.blocked ?? null,
  };
}

function savedLine(r: CurrentRecRow, ctx: Ctx): RecLine {
  const u = ctx.byId.get(r.listingId);
  const market = marketFields(u);
  const replaced = r.replacesListingId === null ? undefined : ctx.byId.get(r.replacesListingId);
  return {
    id: r.id,
    status: r.status,
    listingId: r.listingId,
    securityId: r.securityId,
    symbol: r.symbol,
    name: r.name,
    vehicle: r.vehicle,
    isin: r.isin,
    quoteCurrency: r.quoteCurrency,
    sleeve: r.sleeve,
    weightBps: r.weightBps,
    origin: r.origin,
    replaces: replaced ? { listingId: replaced.listingId, symbol: replaced.symbol } : null,
    horizon: r.horizon ?? (r.sleeve === "satellite" ? "mid" : "long"),
    rationale: r.rationale,
    ...parseKeyStats(r.keyStatsJson),
    sources: parseSources(r.sourcesJson),
    ...NO_ORDER,
    ...market,
    priceAtRec: r.priceAtRec,
    changeSinceRec: market.price !== null && r.priceAtRec ? market.price / r.priceAtRec - 1 : null,
    inPlan: r.status !== "dismissed" && market.blocked === null,
  };
}

function previewLine(h: PlanHolding, pick: PickReason[], ctx: Ctx): RecLine | null {
  const u = ctx.byId.get(h.listingId);
  if (!u) return null;
  return {
    id: null,
    status: "preview",
    listingId: h.listingId,
    securityId: h.securityId,
    symbol: h.symbol,
    name: u.name,
    vehicle: u.vehicle,
    isin: u.isin,
    quoteCurrency: u.quoteCurrency,
    sleeve: h.sleeve,
    weightBps: h.weightBps,
    origin: "baseline",
    replaces: null,
    horizon: h.sleeve === "satellite" ? "mid" : "long",
    rationale: null,
    pick,
    quant: null,
    stats: h.stats,
    sources: [],
    ...NO_ORDER,
    ...marketFields(u),
    priceAtRec: null,
    changeSinceRec: null,
    inPlan: true,
  };
}

function tierOrders(tier: Tier, lines: readonly RecLine[], ctx: Ctx): TierOrders {
  const { inputs } = ctx;
  const plan = ordersFor(
    planLines(
      lines.filter((l) => l.inPlan),
      (id) => ctx.byId.get(id)?.unitPriceCents ?? null,
    ),
    {
      holdings: inputs.holdings,
      newMoneyCents: ctx.newMoneyCents,
      rules: inputs.orderRules,
      spec: TIER_SPECS[tier],
      allowSells: inputs.allowSells,
      monthlyContributionCents: inputs.sizing.monthlyContributionCents,
    },
  );
  const net = netOrders(plan);
  return {
    newMoneyCents: plan.newMoneyCents,
    totalCents: plan.totalCents,
    currentCents: plan.currentCents,
    buysCents: plan.buysCents,
    sellsCents: plan.sellsCents,
    cashCents: plan.cashCents,
    outsidePlanCents: plan.outsidePlanCents,
    lines: plan.lines.flatMap((l): OrderLineView[] => {
      if (l.listingId === null) return [];
      const n = net.get(l.listingId);
      return [
        {
          listingId: l.listingId,
          targetCents: l.targetCents,
          currentCents: l.currentCents,
          orderCents: n?.cents ?? l.orderCents,
          orderUnitsE8: n?.unitsE8 ?? l.orderUnitsE8,
          dropped: l.dropped,
        },
      ];
    }),
    sells: plan.sells.map((s) => ({
      listingId: s.listingId,
      symbol: ctx.byId.get(s.listingId)?.symbol ?? `#${s.listingId}`,
      unitsE8: s.unitsE8,
      cents: s.cents,
    })),
  };
}

function withOrders(lines: readonly RecLine[], orders: TierOrders): RecLine[] {
  const byListing = new Map(orders.lines.map((o) => [o.listingId, o]));
  return lines.map((l) => {
    const o = l.inPlan ? byListing.get(l.listingId) : undefined;
    return o ? { ...l, ...o } : l;
  });
}

function tierProjection(tier: Tier, lines: readonly RecLine[], ctx: Ctx): TierProjection {
  const monthlyCents = Math.max(0, ctx.inputs.sizing.monthlyContributionCents);
  const start = Math.max(0, ctx.inputs.holdingsValueCents + ctx.newMoneyCents);
  const illustrative = start === 0 && monthlyCents === 0;
  const startCents = illustrative ? ILLUSTRATIVE_START_CENTS : start;
  const projection = project({
    weights: currentWeights(lines.filter((l) => l.inPlan)),
    cma: ctx.inputs.cma,
    startCents,
    monthlyCents,
    years: TIER_SPECS[tier].horizonYears.max,
    seed: PROJECTION_SEED,
  });
  const { source, asOf, liveAsOf } = ctx.inputs.cma;
  return {
    ...projection,
    startCents,
    monthlyCents,
    illustrative,
    assumptions: { source, asOf, liveAsOf },
  };
}

function finishTier(base: Omit<TierView, "orders" | "projection" | "weights">, ctx: Ctx): TierView {
  const orders = tierOrders(base.tier, base.lines, ctx);
  const lines = withOrders(base.lines, orders);
  return {
    ...base,
    lines,
    // Dismissed and blocked lines count as cash, as they do in the orders.
    weights: currentWeights(lines.filter((l) => l.inPlan)),
    orders,
    projection: tierProjection(base.tier, lines, ctx),
  };
}

interface StoredAnalysis {
  output: unknown;
  baseline: unknown;
}

/** The highest kind among the rows: one run writes a tier's rows with one origin. */
function planOrigin(rows: readonly CurrentRecRow[]): RecOrigin {
  if (rows.some((r) => r.origin === "llm")) return "llm";
  return rows.some((r) => r.origin === "quant") ? "quant" : "baseline";
}

function aiRole(origin: RecOrigin, output: Record<string, unknown> | null): AiRole | null {
  if (origin !== "llm") return null;
  const rated = numberOrNull(output?.rated);
  if (rated === null) return "weights";
  return rated > 0 ? "views" : "words";
}

function savedTier(
  tier: Tier,
  rows: readonly CurrentRecRow[],
  stored: ReadonlyMap<number, StoredAnalysis>,
  modelNote: ModelNote | null,
  change: PlanChange | null,
  ctx: Ctx,
): TierView {
  const first = rows[0];
  const analysis = first ? stored.get(first.analysisId) : undefined;
  const output = tierEntry(analysis?.output, tier);
  const baseline = tierEntry(analysis?.baseline, tier);
  const missing = (Array.isArray(baseline?.missing) ? baseline.missing : []).filter(
    (s): s is CoreSleeve =>
      typeof s === "string" && (CORE_SLEEVES as readonly string[]).includes(s),
  );
  const origin = planOrigin(rows);
  return finishTier(
    {
      tier,
      source: "saved",
      analysisId: first?.analysisId ?? null,
      savedAt: first?.createdAt ?? null,
      origin,
      aiRole: aiRole(origin, output),
      summary: textOrNull(output?.summary),
      continuity: textOrNull(output?.continuity),
      modelNote,
      change,
      lines: rows.map((r) => savedLine(r, ctx)),
      missing,
    },
    ctx,
  );
}

type StatSource = { stats: SeriesStats | null; beta: number | null };

function previewTier(
  tier: Tier,
  baseline: Baseline,
  sources: ReadonlyMap<number, StatSource>,
  modelNote: ModelNote | null,
  ctx: Ctx,
): TierView {
  const plan = baselinePlan(baseline, sources);
  const pickReasons = new Map<number, PickReason[]>();
  for (const l of baseline.lines)
    if (l.pick) pickReasons.set(l.pick.item.listingId, l.pick.reasons);
  return finishTier(
    {
      tier,
      source: "preview",
      analysisId: null,
      savedAt: null,
      origin: "baseline",
      aiRole: null,
      summary: null,
      continuity: null,
      modelNote,
      change: null,
      lines: plan.holdings.flatMap((h) => {
        const line = previewLine(h, pickReasons.get(h.listingId) ?? [], ctx);
        return line ? [line] : [];
      }),
      missing: baseline.missing,
    },
    ctx,
  );
}

/** Stats for the baseline picks of preview tiers (a few series, not the universe). */
async function previewSources(
  inputs: AnalysisInputs,
  byId: ReadonlyMap<number, UniverseListing>,
  baselines: readonly Baseline[],
): Promise<Map<number, StatSource>> {
  const ids = new Set<number>();
  let benchId: number | null = null;
  for (const b of baselines) {
    for (const l of b.lines) {
      if (!l.pick) continue;
      ids.add(l.pick.item.listingId);
      if (l.sleeve === "core_equity") benchId ??= l.pick.item.listingId;
    }
  }
  const out = new Map<number, StatSource>();
  if (ids.size === 0) return out;
  const listings = [...ids].flatMap((id) => {
    const u = byId.get(id);
    return u ? [{ id, currency: u.quoteCurrency }] : [];
  });
  const series = await loadHomeSeries(listings, inputs.home, { years: 5, today: inputs.today });
  const bench = benchId === null ? undefined : series.get(benchId)?.total;
  for (const id of ids) {
    const s = series.get(id);
    out.set(id, {
      stats: s ? seriesStats(s.total, s.price) : null,
      beta: s && bench ? betaAndCorrelation(s.total, bench).beta : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Analyses and the model
// ---------------------------------------------------------------------------

async function lastAnalysis(
  userId: number,
  now: number,
): Promise<{ summary: AnalysisSummary; validation: unknown } | null> {
  const [row] = await db
    .select({
      id: investAnalyses.id,
      status: investAnalyses.status,
      skipReason: investAnalyses.skipReason,
      trigger: investAnalyses.trigger,
      provider: investAnalyses.provider,
      model: investAnalyses.model,
      startedAt: investAnalyses.startedAt,
      finishedAt: investAnalyses.finishedAt,
      validationJson: investAnalyses.validationJson,
      inputsJson: investAnalyses.inputsJson,
      usageJson: investAnalyses.usageJson,
    })
    .from(investAnalyses)
    .where(and(eq(investAnalyses.userId, userId), eq(investAnalyses.kind, "full")))
    .orderBy(desc(investAnalyses.id))
    .limit(1);
  if (!row) return null;
  const running = row.status === "running";
  const dead = running && (row.startedAt === null || now - row.startedAt.getTime() >= STALE_RUN_MS);
  return {
    summary: {
      id: row.id,
      status: dead ? "failed" : row.status,
      skipReason: dead ? "timed_out" : row.skipReason,
      trigger: row.trigger,
      provider: row.provider,
      model: row.model,
      startedAt: row.startedAt?.getTime() ?? null,
      finishedAt: row.finishedAt?.getTime() ?? null,
      step: running && !dead ? analysisStep(row.id) : null,
      data: running ? null : parseAnalysisData(row.inputsJson),
      usage: running ? null : parseUsage(row.usageJson),
    },
    validation: running ? null : parseJson(row.validationJson),
  };
}

/** The last run that finished: one going now has nothing to show yet. */
async function finishedRun(userId: number) {
  const [row] = await db
    .select({
      startedAt: investAnalyses.startedAt,
      brief: jsonPart(investAnalyses.outputJson, "$.brief"),
      validationJson: investAnalyses.validationJson,
    })
    .from(investAnalyses)
    .where(
      and(
        eq(investAnalyses.userId, userId),
        eq(investAnalyses.kind, "full"),
        inArray(investAnalyses.status, ["ok", "skipped"]),
      ),
    )
    .orderBy(desc(investAnalyses.id))
    .limit(1);
  if (!row) return { brief: null, validation: null };
  const view = parseBrief(parseJson(row.brief));
  return {
    brief: view && { at: row.startedAt?.getTime() ?? null, view },
    validation: parseJson(row.validationJson),
  };
}

async function storedAnalyses(ids: readonly number[]): Promise<Map<number, StoredAnalysis>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: investAnalyses.id,
      outputJson: investAnalyses.outputJson,
      baselineJson: investAnalyses.baselineJson,
    })
    .from(investAnalyses)
    .where(inArray(investAnalyses.id, [...ids]));
  return new Map(
    rows.map((r) => [
      r.id,
      { output: parseJson(r.outputJson), baseline: parseJson(r.baselineJson) },
    ]),
  );
}

export async function llmStateFor(userId: number): Promise<LlmState> {
  const [u] = await db
    .select({
      llmProvider: users.llmProvider,
      llmModel: users.llmModel,
      cloudLlmConsentAt: users.cloudLlmConsentAt,
      cloudLlmConsentProvider: users.cloudLlmConsentProvider,
      cloudLlmConsentModel: users.cloudLlmConsentModel,
    })
    .from(users)
    .where(eq(users.id, userId));
  const info = resolveProvider({ provider: u?.llmProvider ?? null, model: u?.llmModel ?? null });
  return {
    provider: info.provider,
    model: info.model,
    isLocal: info.isLocal,
    // The same test the gateway applies: consent for this exact model.
    consentNeeded: !info.isLocal && !(u && consentCovers(u, info)),
  };
}

function noteFor(last: Awaited<ReturnType<typeof lastAnalysis>>, tier: Tier): ModelNote | null {
  // A run without the model says why in the status line.
  if (last?.summary.status !== "ok") return null;
  const error = tierEntry(last.validation, tier)?.error;
  return typeof error === "string" ? (MODEL_NOTES[error] ?? null) : null;
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

export interface RecommendationsOptions {
  /** Already loaded by the page; saves a second ledger read. */
  portfolio?: PortfolioView;
  /** The clock the portfolio was loaded with, when it's passed. */
  now?: number;
  /** New money to plan orders for; the sizing's deployable cash by default. */
  newMoneyCents?: number;
  /** Only these tiers (in this order). */
  tiers?: readonly Tier[];
}

export async function getRecommendations(
  userId: number,
  opts: RecommendationsOptions = {},
): Promise<RecommendationsView> {
  const now = opts.now ?? Date.now();
  const inputs = await loadAnalysisInputs(userId, now, { portfolio: opts.portfolio });
  const [current, last, finished, llm] = await Promise.all([
    currentPlanRows(userId),
    lastAnalysis(userId, now),
    finishedRun(userId),
    llmStateFor(userId),
  ]);
  const ctx: Ctx = {
    inputs,
    byId: new Map(inputs.universe.map((u) => [u.listingId, u])),
    newMoneyCents: Math.max(0, Math.round(opts.newMoneyCents ?? inputs.sizing.deployableCents)),
  };
  const wanted = opts.tiers ?? TIERS;

  const savedIds = new Set<number>();
  const baselines = new Map<Tier, Baseline>();
  const options = { home: inputs.home, jurisdiction: inputs.jurisdiction };
  // The same rule as the analysis, so the preview and the run pick the same funds.
  const eligible = baselineItems(inputs.universe, inputs.today, options);
  for (const tier of wanted) {
    const first = current.get(tier)?.[0];
    if (first) savedIds.add(first.analysisId);
    else {
      baselines.set(tier, buildBaseline(tier, eligible, options));
    }
  }
  const [stored, sources] = await Promise.all([
    storedAnalyses([...savedIds]),
    previewSources(inputs, ctx.byId, [...baselines.values()]),
  ]);

  const tiers = wanted.map((tier) => {
    const rows = current.get(tier) ?? [];
    const note = noteFor(last, tier);
    const baseline = baselines.get(tier);
    if (rows.length > 0 || !baseline) {
      const change = parseChange(tierEntry(finished.validation, tier));
      return savedTier(tier, rows, stored, note, change, ctx);
    }
    return previewTier(tier, baseline, sources, note, ctx);
  });

  const s = inputs.settings;
  const typed = sizingSettingsOf(s, inputs.home);
  return {
    home: inputs.home,
    jurisdiction: inputs.jurisdiction,
    tierChoice: inputs.tierChoice,
    hasProfile: inputs.profile !== null,
    sizing: inputs.sizing,
    settings: {
      preferredTier: s?.preferredTier ?? null,
      emergencyMonthsOverride: s?.emergencyMonthsOverride ?? null,
      maxDeployBps: s?.maxDeployBps ?? null,
      monthlyContributionBps: s?.monthlyContributionBps ?? null,
      monthlyExpenseOverrideCents: typed.monthlyExpenseOverrideCents,
      monthlyIncomeOverrideCents: typed.monthlyIncomeOverrideCents,
      deployFixedCents: typed.deployFixedCents,
      contributionFixedCents: typed.contributionFixedCents,
      allowSells: inputs.allowSells,
    },
    orderRules: inputs.orderRules,
    holdingsValueCents: inputs.holdingsValueCents,
    tiers,
    lastAnalysis: last?.summary ?? null,
    brief: finished.brief,
    llm,
    baseAssumptions: assumptionsWithout(liveReturns(inputs.macro, inputs.home)),
  };
}
