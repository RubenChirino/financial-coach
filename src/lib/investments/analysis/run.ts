import "server-only";

import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db/client";
import { investAnalyses, investJournal, investRecommendations, users } from "@/db/schema";
import { env } from "@/lib/env";
import {
  allowedModelForUser,
  type LlmHandle,
  type LlmPurpose,
  llmRefusalCode,
  modelInfoForUser,
  modelDigest as ollamaDigest,
  resolveModelForUser,
} from "@/lib/llm/gateway";
import type { ProviderInfo } from "@/lib/llm/provider";
import type { SeriesPoint } from "../adjust";
import {
  type Baseline,
  type BaselineOptions,
  buildBaseline,
  type PickReason,
  pickCore,
} from "../baseline";
import { marketData } from "../config";
import { refreshFundamentals } from "../fundamentals/refresh";
import { loadFundamentals } from "../fundamentals/store";
import { earningsYield, type FundamentalsView } from "../fundamentals/types";
import { type Fact, macroFacts } from "../macro/lines";
import { refreshMacro } from "../macro/refresh";
import { loadDecisions, loadMemory, type MemoryEvent } from "../memory";
import { memoryPromptLines } from "../memory-digest";
import {
  companyFeed,
  defaultFeeds,
  feedsFor,
  type NewsFeed,
  recentHeadlines,
  refreshNews,
} from "../news";
import {
  type CheckedProposal,
  checkProposals,
  collectProposals,
  storeProposals,
} from "../proposals";
import { budgeted } from "../providers/budget";
import { redact } from "../providers/http";
import type { MarketDataProvider } from "../providers/market-data";
import { refreshForUser } from "../refresh";
import { VIX_SYMBOL } from "../review/market";
import { loadHomeSeries } from "../series";
import { homeCurrencyOf } from "../settings";
import type { Sizing, SizingGuard } from "../sizing";
import { betaAndCorrelation, monthsBefore, type SeriesStats, seriesStats } from "../stats";
import { capText } from "../text";
import { TIER_SPECS } from "../tiers";
import { type AnalysisTrigger, BPS, TIERS, type Tier } from "../types";
import { ensureUniverse } from "../universe";
import {
  type Draft,
  explainHeadlines,
  explainRows,
  gatherViews,
  type NewsDesk,
  publicEvidence,
  type Views,
} from "./advise";
import type { Calibration } from "./calibration";
import { loadCalibration } from "./calibration-data";
import {
  type Candidate,
  type CandidateSource,
  rankSatellites,
  selectCandidates,
} from "./candidates";
import { type Explanation, isEmpty, withExplanation } from "./claims";
import { positionCosts } from "./costs";
import { type CurrentRecRow, currentPlanRows, summarizedTiers } from "./current";
import {
  assumptionEvidence,
  type Evidence,
  investorEvidence,
  marketEvidence,
  planEvidence,
  type Registry,
  registryOf,
} from "./evidence";
import { scoreFactors } from "./factors";
import {
  baselineItems,
  completeness,
  completenessLine,
  type DataCompleteness,
  freshPrice,
  isFresh,
} from "./freshness";
import { type AnalysisInputs, loadAnalysisInputs, type UniverseListing } from "./inputs";
import { netOrders, ordersFor, planLines } from "./plans";
import { type PromptHolding, sha256 } from "./prompt";
import {
  buildQuant,
  DISMISSED_DAYS,
  dismissedSymbols,
  planRisk,
  type QuantResult,
  quantLines,
  switchValue,
} from "./quant";
import { cachedResearch } from "./research-cache";
import { type MixRisk, type WeeklyLevels, weeklyLevels } from "./risk";
import { decideStability, type StabilityDecision } from "./stability";
import { investorFacts, type PromptFinances } from "./stage-prompts";
import {
  type Critique,
  critique,
  type Explained,
  explain,
  OutOfTime,
  type RunUsage,
  type Stage,
  type StageContext,
  usageMeter,
} from "./stages";
import { refreshUniverse } from "./universe-refresh";
import { baselinePlan, CASH_SYMBOL, type TierPlan } from "./validate";

/**
 * One Investments analysis, run in the background after the request that
 * started it (`after()`), so the page never waits for the model.
 *
 *  1. Market data: what the user holds, then every recommendable listing and
 *     the VIX (stalest first), each skipped while fresh, within the
 *     day's call budget (`providers/budget.ts`). Without a provider the cache
 *     as it is (manual prices) is used. Instruments left without a current
 *     price are kept out of the candidates (`freshness.ts`).
 *  2. Stats per listing, beta against the core equity fund, and a few
 *     market-wide lines (trend, VIX, EUR/USD, breadth).
 *  3. News: the fixed topic feeds, plus company feeds for the curated stocks
 *     the factor ranking puts first. That ranking ignores holdings, and it
 *     runs only when every listing was refreshed, so which companies are
 *     searched never depends on what anyone holds.
 *  4. Per tier, without a model: the rules-based baseline, and the quant plan
 *     the optimizer makes of it (`quant.ts`) when there is enough history.
 *  5. When a model may be used, its stages (`stages.ts`, `advise.ts`): a
 *     market brief and research on the candidates, whose ratings the optimizer
 *     takes as weak views; then, per tier, an explanation of the plan and an
 *     independent check of every claim in it. The model never sets a weight,
 *     and it can only cite facts code holds (`evidence.ts`). A local model
 *     only explains.
 *  6. Stability decides, per tier, whether the new plan replaces the current
 *     one or the run only reconfirms it: a move has to pay for its costs.
 *  7. Everything is written in one batch: the analysis row (with what the
 *     model was shown, answered and cost), superseded and new recommendations,
 *     and the journal.
 *
 * A model refusal (no cloud consent, quota) or an unreachable model stops
 * the model for the rest of the run. If that happens during the research, its
 * ratings are thrown away whole; the plans code made stand either way.
 */

/** A running row older than this is a run that died (a restart): it is closed as failed. */
export const STALE_RUN_MS = 60 * 60_000;
/**
 * How long after its start a run may still use the model. The rest of the
 * hour is for saving, so a slow model costs the plan some words, not the plan.
 */
export const MODEL_TIME_MS = 50 * 60_000;
const DAY_MS = 86_400_000;
const HEADLINE_DAYS = 14;
const MAX_HEADLINES = 40;
const COMPANY_HEADLINES = 5;
const COMPANY_FEEDS = 6;
const MAX_STORED_PROMPT_CHARS = 20_000;
const MAX_STORED_ANSWER_CHARS = 8_000;

/** Read for the market lines only; never recommended. */
export { VIX_SYMBOL };

const FATAL_CODES: ReadonlySet<string> = new Set([
  "unauthorized",
  "rate_limited",
  "not_configured",
]);

// ---------------------------------------------------------------------------
// Rows and progress
// ---------------------------------------------------------------------------

export type AnalysisStep = "market_data" | "news" | Stage | "optimize" | "saving";

/** Where each running analysis is, for the status poll. In-process only. */
const steps = new Map<number, AnalysisStep>();

export function analysisStep(analysisId: number): AnalysisStep | null {
  return steps.get(analysisId) ?? null;
}

export interface StartedRun {
  analysisId: number;
  /** A run was already going: no new one was started. */
  reused: boolean;
}

async function openRow(userId: number, trigger: AnalysisTrigger, now: number): Promise<StartedRun> {
  const running = await db
    .select({ id: investAnalyses.id, startedAt: investAnalyses.startedAt })
    .from(investAnalyses)
    .where(
      and(
        eq(investAnalyses.userId, userId),
        eq(investAnalyses.kind, "full"),
        eq(investAnalyses.status, "running"),
      ),
    );
  let live: number | null = null;
  const dead: number[] = [];
  for (const r of running) {
    const age = r.startedAt ? now - r.startedAt.getTime() : Number.POSITIVE_INFINITY;
    if (age < STALE_RUN_MS) live = Math.max(live ?? 0, r.id);
    else dead.push(r.id);
  }
  if (dead.length > 0) {
    await db
      .update(investAnalyses)
      .set({ status: "failed", skipReason: "timed_out", finishedAt: new Date(now) })
      .where(inArray(investAnalyses.id, dead));
  }
  if (live !== null) return { analysisId: live, reused: true };
  const [row] = await db
    .insert(investAnalyses)
    .values({ userId, kind: "full", trigger, status: "running", startedAt: new Date(now) })
    .returning({ id: investAnalyses.id });
  if (!row) throw new Error("insert failed");
  return { analysisId: row.id, reused: false };
}

const opening = new Map<number, Promise<StartedRun>>();

/**
 * The analysis row to run, or the one already running for the user. Calls
 * for one user are serialized, so a double click starts one run.
 */
export function startAnalysisRow(
  userId: number,
  trigger: AnalysisTrigger,
  now: number = Date.now(),
): Promise<StartedRun> {
  const pending = opening.get(userId);
  if (pending) return pending;
  const run = openRow(userId, trigger, now).finally(() => opening.delete(userId));
  opening.set(userId, run);
  return run;
}

// ---------------------------------------------------------------------------
// Market data, stats and the market lines
// ---------------------------------------------------------------------------

/** A universe listing with its stats and beta: what the baseline and candidates read. */
export type Source = UniverseListing &
  Pick<CandidateSource, "stats" | "beta" | "fresh" | "fundamentals" | "factors">;

/** How the run's market data refresh went. */
export interface DataRefresh {
  /** Every recommendable listing was refreshed (a provider, no fatal error). */
  complete: boolean;
  /** Provider calls this run spent and had left; null without a budget. */
  callsUsed: number | null;
  callsLeft: number | null;
}

export type DataReport = DataCompleteness & Omit<DataRefresh, "complete">;

interface Market {
  sources: Source[];
  byId: Map<number, Source>;
  /** Trend, volatility, currency, rates and data completeness, as citable facts. */
  facts: Fact[];
  /** Every recommendable listing was refreshed (a provider, no fatal error). */
  complete: boolean;
  data: DataReport;
  /** Week-by-week home-currency total return levels: what the risk model reads. */
  weekly: Map<number, WeeklyLevels>;
  /** Day-by-day home-currency total returns: what past opinions are checked against. */
  totals: Map<number, readonly SeriesPoint[]>;
}

function errorText(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}

/**
 * Refreshes what the user holds, then the rest of the universe, stalest
 * first, within the day's call budget. Complete when nothing stopped it.
 */
async function refreshMarket(
  userId: number,
  base: MarketDataProvider | null,
  now: number,
): Promise<DataRefresh> {
  if (!base) return { complete: false, callsUsed: null, callsLeft: null };
  const { provider, budget } = await budgeted(base, now);
  const complete = await refreshAll(userId, provider, now);
  return { complete, callsUsed: budget?.used ?? null, callsLeft: budget?.left ?? null };
}

async function refreshAll(
  userId: number,
  provider: MarketDataProvider,
  now: number,
): Promise<boolean> {
  const held = await refreshForUser(userId, { provider, now });
  if (held.issues.some((i) => FATAL_CODES.has(i.code))) return false;
  const home = await homeCurrencyOf(userId);
  return (await refreshUniverse(provider, { now, home })).complete;
}

function signedPct(v: number): string {
  const p = (v * 100).toFixed(1);
  return v >= 0 ? `+${p}%` : `${p}%`;
}

export interface RegimeInput {
  home: string;
  bench: { symbol: string; stats: SeriesStats | null } | null;
  vix: number | null;
  eurUsd: { now: number; monthAgo: number | null } | null;
  breadth: { above: number; total: number } | null;
}

function trendFact({ bench, home }: RegimeInput): Fact | null {
  const s = bench?.stats;
  if (!bench || !s) return null;
  const gap = s.sma200Gap;
  const parts: string[] = [];
  if (s.returns.m1 !== null) parts.push(`1m ${signedPct(s.returns.m1)}`);
  if (s.returns.y1 !== null) parts.push(`1y ${signedPct(s.returns.y1)}`);
  if (gap !== null) {
    const side = gap >= 0 ? "above" : "below";
    parts.push(`${Math.abs(gap * 100).toFixed(1)}% ${side} its 200-day average`);
  }
  if (parts.length === 0) return null;
  return {
    key: "trend",
    text: `${bench.symbol} (core equity, in ${home}): ${parts.join(", ")}`,
    ...(gap !== null && { value: { value: gap, format: "change" } }),
  };
}

/** Market-wide context for the model, in English. Public data only. */
export function regimeFacts(input: RegimeInput): Fact[] {
  const trend = trendFact(input);
  const facts: Fact[] = trend ? [trend] : [];
  if (input.vix !== null && Number.isFinite(input.vix)) {
    facts.push({
      key: "vix",
      text: `VIX ${input.vix.toFixed(1)}`,
      value: { value: input.vix, format: "number" },
    });
  }
  if (input.eurUsd) {
    const { now, monthAgo } = input.eurUsd;
    const change = monthAgo ? ` (1m ${signedPct(now / monthAgo - 1)})` : "";
    facts.push({
      key: "eurusd",
      text: `EUR/USD ${now.toFixed(4)}${change}`,
      value: { value: now, format: "number" },
    });
  }
  if (input.breadth && input.breadth.total >= 5) {
    const share = Math.round((input.breadth.above / input.breadth.total) * 100);
    facts.push({
      key: "breadth",
      text: `breadth: ${share}% of ${input.breadth.total} equity instruments above their 200-day average`,
      value: { value: share / 100, format: "percent" },
    });
  }
  return facts;
}

function baselineOptions(inputs: AnalysisInputs): BaselineOptions {
  return { home: inputs.home, jurisdiction: inputs.jurisdiction };
}

async function buildMarket(inputs: AnalysisInputs, refresh: DataRefresh): Promise<Market> {
  const { universe, home, today, fx } = inputs;
  const inScope = universe.filter((u) => u.blocked === null || u.held);
  const series = await loadHomeSeries(
    inScope.map((u) => ({ id: u.listingId, currency: u.quoteCurrency })),
    home,
    { years: 5, today },
  );
  const stats = new Map<number, SeriesStats>();
  for (const [id, s] of series) {
    const st = seriesStats(s.total, s.price);
    if (st) stats.set(id, st);
  }
  const fundamentals = await loadFundamentals(
    universe.filter((u) => u.vehicle === "stock").map((u) => u.securityId),
  );
  const fundamentalsOf = (u: UniverseListing): FundamentalsView | null => {
    const f = fundamentals.get(u.securityId)?.fundamentals;
    if (!f) return null;
    return { ...f, earningsYield: earningsYield(f, freshPrice(u, today), u.quoteCurrency) };
  };
  const opts = baselineOptions(inputs);
  const bench = pickCore(baselineItems(universe, today, opts), "core_equity", opts)?.item ?? null;
  const benchTotal = bench ? series.get(bench.listingId)?.total : undefined;
  const measured: Source[] = universe.map((u) => {
    const own = series.get(u.listingId);
    return {
      ...u,
      stats: stats.get(u.listingId) ?? null,
      beta: own && benchTotal ? betaAndCorrelation(own.total, benchTotal).beta : null,
      fresh: isFresh(u.priceDay, today),
      fundamentals: fundamentalsOf(u),
    };
  });
  const factors = scoreFactors(measured);
  const sources = measured.map((s) => ({ ...s, factors: factors.get(s.listingId) ?? null }));
  const data = completeness(universe, today);

  const equities = sources.filter(
    (s) =>
      s.blocked === null &&
      (s.sleeve === "core_equity" || s.sleeve === "satellite") &&
      s.stats?.sma200Gap !== null &&
      s.stats?.sma200Gap !== undefined,
  );
  const eurNow = fx.rate("EUR", "USD", today)?.rate ?? null;
  const eurBefore = fx.rate("EUR", "USD", monthsBefore(today, 1))?.rate ?? null;
  const vix = universe.find((u) => u.symbol === VIX_SYMBOL);
  const facts = regimeFacts({
    home,
    bench: bench ? { symbol: bench.symbol, stats: stats.get(bench.listingId) ?? null } : null,
    vix: vix?.price ?? null,
    eurUsd: eurNow ? { now: eurNow, monthAgo: eurBefore } : null,
    breadth: {
      above: equities.filter((s) => (s.stats?.sma200Gap ?? 0) > 0).length,
      total: equities.length,
    },
  });
  facts.push(...macroFacts(inputs.macro));
  const dataLine = completenessLine(data);
  if (dataLine) facts.push({ key: "data", text: dataLine });
  return {
    sources,
    byId: new Map(sources.map((s) => [s.listingId, s])),
    facts,
    complete: refresh.complete,
    data: { ...data, callsUsed: refresh.callsUsed, callsLeft: refresh.callsLeft },
    weekly: new Map([...series].map(([id, s]) => [id, weeklyLevels(s.total)])),
    totals: new Map([...series].map(([id, s]) => [id, s.total])),
  };
}

// ---------------------------------------------------------------------------
// News
// ---------------------------------------------------------------------------

/** The feeds this run reads; refreshes the ones that are due. */
async function refreshFeeds(
  market: Market,
  now: number,
  fetchImpl: typeof fetch | undefined,
): Promise<NewsFeed[]> {
  const feeds = defaultFeeds();
  if (market.complete) {
    const seen = new Set<number>();
    // Only curated stocks are compared: one the user added must not change the order.
    const stocks = rankSatellites(
      market.sources.filter((s) => s.vehicle === "stock" && s.fresh && s.metadataSource === "seed"),
    )
      .filter((s) => s.newsQuery !== null)
      .filter((s) => !seen.has(s.securityId) && seen.add(s.securityId))
      .slice(0, COMPANY_FEEDS);
    for (const s of stocks) {
      feeds.push(companyFeed({ securityId: s.securityId, newsQuery: s.newsQuery as string }));
    }
  }
  try {
    await refreshNews(feeds, { now, fetchImpl });
  } catch (err) {
    console.warn("[investments] news refresh failed:", redact(String(err)));
  }
  return feeds;
}

/** Headlines about the run's candidates, newest first, without repeats. */
async function loadNews(
  feeds: readonly NewsFeed[],
  drafts: readonly Draft[],
  now: number,
): Promise<NewsDesk> {
  const candidates = drafts.flatMap((d) => d.candidates);
  const exposures = new Set(candidates.flatMap((c) => (c.exposureKey ? [c.exposureKey] : [])));
  const sinceMs = now - HEADLINE_DAYS * DAY_MS;
  const stocks = new Set(candidates.filter((c) => c.kind === "stock").map((c) => c.securityId));
  const general = await recentHeadlines({
    feedIds: feedsFor(feeds, exposures)
      .filter((f) => f.securityId === undefined)
      .map((f) => f.id),
    sinceMs,
    limit: MAX_HEADLINES,
  });
  const company = await Promise.all(
    [...stocks].map(async (id) => {
      const own = await recentHeadlines({
        feedIds: [],
        securityIds: [id],
        sinceMs,
        limit: COMPANY_HEADLINES,
      });
      return [id, own] as const;
    }),
  );
  return { general, company: new Map(company) };
}

// ---------------------------------------------------------------------------
// Per tier
// ---------------------------------------------------------------------------

/** Why the model wasn't used (for the rest of the run). */
export type LlmStop =
  | "llm_off"
  | "cloudConsentRequired"
  | "rateLimited"
  | "llm_unavailable"
  | "model_changed"
  | "out_of_time"
  | SizingGuard;

export type TierError = "prompt_too_long" | "invalid_answer" | LlmStop;

interface TierOutcome extends Draft {
  /** The plan code made before the model was asked: what its part is measured against. */
  codePlan: TierPlan;
  /** Ratings of the model the optimizer weighed for this plan; 0 without any. */
  rated: number;
  explained: Explained | null;
  critique: Critique | null;
  error: TierError | null;
}

function holdingsForPrompt(
  inputs: AnalysisInputs,
  byId: ReadonlyMap<number, Source>,
): PromptHolding[] {
  const total = inputs.holdingsValueCents;
  if (total <= 0) return [];
  const agg = new Map<number, PromptHolding & { cents: number }>();
  for (const h of inputs.holdings) {
    const row = agg.get(h.listingId);
    if (row) row.cents += h.valueCents;
    else {
      agg.set(h.listingId, {
        symbol: byId.get(h.listingId)?.symbol ?? `#${h.listingId}`,
        sleeve: h.sleeve,
        weightPct: 0,
        cents: h.valueCents,
      });
    }
  }
  return [...agg.values()]
    .sort((a, b) => b.cents - a.cents)
    .map((a) => ({ symbol: a.symbol, sleeve: a.sleeve, weightPct: (a.cents / total) * 100 }));
}

function previousForPrompt(rows: readonly CurrentRecRow[]): PromptHolding[] {
  if (rows.length === 0) return [];
  const lines: PromptHolding[] = rows.map((r) => ({
    symbol: r.symbol,
    sleeve: r.sleeve,
    weightPct: r.weightBps / 100,
  }));
  const cash = BPS - rows.reduce((s, r) => s + r.weightBps, 0);
  if (cash > 0) lines.push({ symbol: CASH_SYMBOL, sleeve: "cash", weightPct: cash / 100 });
  return lines;
}

interface RunContext {
  userId: number;
  analysisId: number;
  now: number;
  language: "en" | "es";
  inputs: AnalysisInputs;
  market: Market;
  current: Map<Tier, CurrentRecRow[]>;
  /** The tiers whose current plan was saved with a summary in words. */
  summarized: ReadonlySet<Tier>;
  memory: MemoryEvent[];
  /** Every dismissal and purchase that can still rule an instrument out. */
  decisions: MemoryEvent[];
  /** What the model's past opinions were worth. */
  calibration: Calibration;
}

interface LlmUse {
  stop: LlmStop | null;
  info: ProviderInfo | null;
  /** Its ratings or its words are in at least one plan. */
  used: boolean;
}

function promptFinances(s: Sizing): PromptFinances {
  return {
    spendingCents: s.byPurpose.spending,
    emergencyCents: s.byPurpose.emergency,
    emergencyTargetCents: s.emergencyTargetCents,
    savingsCents: s.byPurpose.savings,
    debtCents: s.debts.totalCents,
    expensiveDebtCents: s.debts.expensiveCents,
    debtMonthlyCents: s.debts.monthlyPaymentCents,
    guard: s.guard,
  };
}

/** The investor's side of an explanation: enums, percentages and rounded amounts. */
function investorFor(ctx: RunContext, tier: Tier): Evidence[] {
  const { inputs } = ctx;
  const p = inputs.profile;
  return investorEvidence(
    investorFacts({
      home: inputs.home,
      money: {
        investedCents: inputs.holdingsValueCents,
        newMoneyCents: inputs.sizing.deployableCents,
        monthlyCents: inputs.sizing.monthlyContributionCents,
      },
      finances: promptFinances(inputs.sizing),
      profile: p
        ? {
            riskTolerance: p.riskTolerance,
            horizon: p.horizon,
            ageRange: p.ageRange,
            dependents: p.dependents,
          }
        : null,
      memory: memoryPromptLines(ctx.memory, tier),
    }),
  );
}

/** Fees and tax of moving each instrument, from the user's broker and holdings. */
function costsFor(inputs: AnalysisInputs) {
  return positionCosts({
    brokerName: inputs.brokerName,
    jurisdiction: inputs.jurisdiction,
    today: inputs.today,
    holdings: inputs.portfolio.holdings.flatMap((h) =>
      h.valueCents !== null && h.valueCents > 0
        ? [
            {
              securityId: h.securityId,
              valueCents: h.valueCents,
              unrealizedCents: h.unrealizedCents ?? 0,
            },
          ]
        : [],
    ),
    newMoneyCents: inputs.sizing.deployableCents,
    eurRate: inputs.fx.rate(inputs.home, "EUR", inputs.today)?.rate ?? null,
  });
}

function quantFor(
  ctx: RunContext,
  tier: Tier,
  baseline: Baseline,
  candidates: readonly Candidate[],
  ratings?: Views["ratings"],
): QuantResult | null {
  const { inputs, market } = ctx;
  return buildQuant({
    tier,
    baseline,
    candidates,
    current: (ctx.current.get(tier) ?? []).map((r) => r.listingId),
    weekly: market.weekly,
    cma: inputs.cma,
    macro: inputs.macro,
    costOf: costsFor(inputs),
    allowSells: inputs.allowSells,
    dismissed: dismissedSymbols(ctx.decisions, tier, ctx.now),
    ratings,
    calibration: ctx.calibration.factor,
  });
}

function draftTier(ctx: RunContext, tier: Tier): Draft {
  const opts = baselineOptions(ctx.inputs);
  const baseline = buildBaseline(
    tier,
    baselineItems(ctx.market.sources, ctx.inputs.today, opts),
    opts,
  );
  const candidates = selectCandidates(tier, ctx.market.sources, baseline, opts);
  const quant = quantFor(ctx, tier, baseline, candidates);
  return {
    tier,
    baseline,
    candidates,
    quant,
    plan: quant?.plan ?? baselinePlan(baseline, ctx.market.byId),
  };
}

/** The tier's plan with the model's ratings among the optimizer's views. */
function optimizeTier(ctx: RunContext, draft: Draft, views: Views | null): TierOutcome {
  const outcome: TierOutcome = {
    ...draft,
    codePlan: draft.plan,
    rated: 0,
    explained: null,
    critique: null,
    error: null,
  };
  if (!views || views.ratings.size === 0 || !draft.quant) return outcome;
  const quant = quantFor(ctx, draft.tier, draft.baseline, draft.candidates, views.ratings);
  const rated = quant?.model.views.filter((v) => v.source === "ai").length ?? 0;
  if (!quant?.plan || rated === 0) return outcome;
  return { ...outcome, quant, rated, plan: { ...quant.plan, origin: "llm" } };
}

/**
 * The user picked another model while the run was going. What the first one
 * said can't be finished by the second, nor stored as its own.
 */
class ModelChanged extends Error {}

/** Stops the model for the rest of the run, saying why. */
function stopModel(llm: LlmUse, err: unknown): LlmStop {
  if (err instanceof ModelChanged) {
    llm.stop = "model_changed";
    return llm.stop;
  }
  if (err instanceof OutOfTime) {
    llm.stop = "out_of_time";
    return llm.stop;
  }
  const refusal = llmRefusalCode(err);
  if (!refusal) {
    // Usually just a stopped local model: the message says enough.
    console.warn(
      "[investments] the model failed; the rest of the run uses the plans code made:",
      redact(err instanceof Error ? err.message : String(err)),
    );
  }
  llm.stop = refusal ?? "llm_unavailable";
  return llm.stop;
}

/** What the model stages share in a run. */
interface Desk {
  stages: StageContext;
  news: NewsDesk;
  market: Evidence[];
  registry: Registry;
  views: Views | null;
}

async function explainOutcome(ctx: RunContext, o: TierOutcome, desk: Desk): Promise<void> {
  const previous = ctx.current.get(o.tier) ?? [];
  const plan = planFacts(ctx, o);
  const investor = investorFor(ctx, o.tier);
  o.explained = await explain(desk.stages, {
    plan: o.plan,
    registry: new Map([...desk.registry, ...registryOf(plan, investor)]),
    input: {
      tier: o.tier,
      spec: TIER_SPECS[o.tier],
      language: ctx.language,
      investor,
      holdings: holdingsForPrompt(ctx.inputs, ctx.market.byId),
      previous: previousForPrompt(previous),
      plan,
      rows: explainRows(o.plan, o.candidates, desk.views),
      market: desk.market,
      brief: desk.views?.brief
        ? {
            regime: desk.views.brief.regime,
            drivers: desk.views.brief.drivers.map((d) => d.text),
          }
        : null,
      headlines: explainHeadlines(o.plan, desk.news, desk.views, ctx.now),
      known: o.candidates.map((c) => c.symbol),
    },
  });
  o.error = o.explained.error;
  if (o.explained.outage) throw o.explained.outage;
}

/** The independent check of a cloud model's words. */
async function checkOutcome(
  ctx: RunContext,
  o: TierOutcome,
  stages: StageContext,
  onStep: () => void,
): Promise<void> {
  const e = o.explained;
  if (!e?.explanation || e.isLocal) return;
  onStep();
  o.critique = await critique(stages, e.explanation, e.rewrite, planFacts(ctx, o));
  if (o.critique?.outage) throw o.critique.outage;
  if (!finalWords(o)) o.error = "invalid_answer";
}

function planFacts(ctx: RunContext, o: TierOutcome): Evidence[] {
  return planEvidence({
    tier: o.tier,
    holdings: o.plan.holdings,
    cashBps: o.plan.cashBps,
    risk: outcomeRisk(ctx, o),
    previous: new Map((ctx.current.get(o.tier) ?? []).map((r) => [r.symbol, r.weightBps])),
  });
}

/**
 * The claims that go on the cards. A cloud model's words need a finished
 * check: without one the plan goes without words. A local model has no
 * critic, so its words stand on code's checks.
 */
function finalWords(o: TierOutcome): Explanation | null {
  const unchecked = o.explained?.isLocal ? o.explained.explanation : null;
  const words = o.critique?.explanation ?? unchecked;
  return words && !isEmpty(words) ? words : null;
}

/** Every stage of the model over the drafts. Whatever fails, each tier keeps a plan code made. */
async function advise(
  ctx: RunContext,
  drafts: readonly Draft[],
  llm: LlmUse,
  desk: Omit<Desk, "views" | "registry" | "market">,
  onStep: (step: AnalysisStep) => void,
): Promise<{ outcomes: TierOutcome[]; views: Views | null; registry: Registry }> {
  const market = marketEvidence(ctx.market.facts);
  const assumptions = assumptionEvidence(ctx.inputs.cma);
  const registry = publicEvidence(drafts, market, assumptions, desk.news);
  let views: Views | null = null;
  if (!llm.stop) {
    try {
      views = await gatherViews(desk.stages, {
        drafts,
        market,
        assumptions,
        news: desk.news,
        registry,
        now: ctx.now,
        language: ctx.language,
        onStep,
        cached: (model) => cachedResearch(ctx.userId, model, ctx.now),
      });
    } catch (err) {
      stopModel(llm, err);
    }
  }
  onStep("optimize");
  const outcomes = drafts.map((d) => optimizeTier(ctx, d, views));

  for (const o of outcomes) {
    if (llm.stop) {
      o.error ??= llm.stop;
      continue;
    }
    // Each tier is finished before the next one, so a later failure doesn't cost it its words.
    try {
      onStep("explain");
      await explainOutcome(ctx, o, { ...desk, market, registry, views });
      await checkOutcome(ctx, o, desk.stages, () => onStep("critic"));
    } catch (err) {
      o.error = stopModel(llm, err);
    }
  }
  for (const o of outcomes) {
    const words = finalWords(o);
    if (words) o.plan = withExplanation(o.plan, words, (id) => ctx.market.byId.get(id));
    if (words || o.rated > 0) llm.used = true;
  }
  return { outcomes, views, registry };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

type NewRecommendation = typeof investRecommendations.$inferInsert;

/** The risk of the plan a tier ends with, whoever made it. */
function outcomeRisk(ctx: RunContext, o: TierOutcome): MixRisk | null {
  return o.quant ? planRisk(o.plan, o.quant.model, ctx.market.weekly) : null;
}

function recommendationRows(
  ctx: RunContext,
  o: TierOutcome,
  views: Views | null,
  at: Date,
): NewRecommendation[] {
  const { inputs, market } = ctx;
  const lines = planLines(o.plan.holdings, (id) => market.byId.get(id)?.unitPriceCents ?? null);
  const orders = netOrders(
    ordersFor(lines, {
      holdings: inputs.holdings,
      newMoneyCents: inputs.sizing.deployableCents,
      rules: inputs.orderRules,
      spec: TIER_SPECS[o.tier],
      allowSells: inputs.allowSells,
      monthlyContributionCents: inputs.sizing.monthlyContributionCents,
    }),
  );
  const pickReasons = new Map<number, PickReason[]>();
  for (const l of o.baseline.lines)
    if (l.pick) pickReasons.set(l.pick.item.listingId, l.pick.reasons);
  const quant = quantLines(
    o.plan,
    outcomeRisk(ctx, o),
    (id) => market.byId.get(id),
    new Set(pickReasons.keys()),
    views?.opinions,
  );
  return o.plan.holdings.map((h): NewRecommendation => {
    const listing = market.byId.get(h.listingId);
    const order = orders.get(h.listingId);
    return {
      userId: ctx.userId,
      analysisId: ctx.analysisId,
      tier: o.tier,
      listingId: h.listingId,
      origin: o.plan.origin,
      replacesListingId: h.replacesListingId,
      sleeve: h.sleeve,
      weightBps: h.weightBps,
      targetCents: order?.targetCents ?? 0,
      orderCents: order?.cents ?? 0,
      orderUnitsE8: order?.unitsE8 ?? 0,
      currency: inputs.home,
      horizon: h.sleeve === "satellite" ? "mid" : "long",
      rationale: h.reason,
      keyStatsJson: JSON.stringify({
        stats: h.stats,
        pick: pickReasons.get(h.listingId) ?? [],
        quant: quant.get(h.listingId) ?? null,
      }),
      sourcesJson: JSON.stringify(h.sources),
      priceAtRec: listing?.price ?? null,
      fxAtRec: listing?.fxToHome ?? null,
      status: "active",
      statusAt: at,
      createdAt: at,
    };
  });
}

/** Each claim kept, with the ids behind it: the trail from a sentence to its facts. */
function storedClaims(o: TierOutcome) {
  const words = finalWords(o);
  if (!words) return null;
  const own = (claims: Explanation["summary"]) =>
    claims.map((c) => ({ text: c.text, cites: c.cites.map((e) => e.id) }));
  return {
    holdings: Object.fromEntries([...words.holdings].map(([s, claims]) => [s, own(claims)])),
    summary: own(words.summary),
    continuity: own(words.continuity),
  };
}

function storedViews({ views, registry }: { views: Views | null; registry: Registry }) {
  if (!views) return {};
  const { brief, research } = views;
  const cited = new Set(brief?.drivers.flatMap((d) => d.cites) ?? []);
  return {
    brief: brief && {
      regime: brief.regime,
      drivers: brief.drivers,
      // As they were then: the page shows each statement with what it rests on.
      sources: [...cited].flatMap((id) => registry.get(id.toUpperCase()) ?? []),
      samples: brief.samples,
      exposures: Object.fromEntries(brief.exposures),
    },
    research: Object.fromEntries(research),
    reused: views.reused,
  };
}

function storedAnswer(answer: unknown): string | null {
  if (answer === null || answer === undefined) return null;
  const text = typeof answer === "string" ? answer : JSON.stringify(answer);
  return capText(text, MAX_STORED_ANSWER_CHARS);
}

function byTier<T>(outcomes: readonly TierOutcome[], f: (o: TierOutcome) => T): Record<string, T> {
  return Object.fromEntries(outcomes.map((o) => [o.tier, f(o)]));
}

/** What the tier's new plan would gain and cost against the current one; null when unknown. */
function valueOfSwitch(ctx: RunContext, o: TierOutcome, rows: readonly CurrentRecRow[]) {
  if (!o.quant || rows.length === 0) return null;
  const costOf = costsFor(ctx.inputs);
  return switchValue(rows, o.plan.holdings, o.quant.model, (id) => {
    const source = ctx.market.byId.get(id);
    if (!source) return { buyRate: 0, sellRate: 0 };
    const { feeRate, taxRate } = costOf(source);
    // Without permission to sell, nothing is sold: no fee and no tax.
    return { buyRate: feeRate, sellRate: ctx.inputs.allowSells ? feeRate + taxRate : 0 };
  });
}

/**
 * Each weight that differs between the plan in force and this run's, cash
 * included, whether or not it was adopted.
 */
function storedChange(ctx: RunContext, o: TierOutcome, d: StabilityDecision | undefined) {
  const rows = ctx.current.get(o.tier) ?? [];
  const before = new Map(previousForPrompt(rows).map((r) => [r.symbol, r.weightPct * 100]));
  const after = new Map(o.plan.holdings.map((h) => [h.symbol, h.weightBps]));
  if (o.plan.cashBps > 0) after.set(CASH_SYMBOL, o.plan.cashBps);
  const worth = d?.action === "keep" ? d.notWorthIt : undefined;
  return {
    changes: [...new Set([...before.keys(), ...after.keys()])]
      .map((s) => [s, Math.round(before.get(s) ?? 0), after.get(s) ?? 0] as const)
      .filter(([, b, a]) => b !== a),
    ...(worth && {
      worth: { gainBps: Math.round(worth.gainBps), costBps: Math.round(worth.costBps) },
    }),
  };
}

/** A plan's weights by listing, for the track record of each step that made it. */
const storedPlan = (plan: TierPlan) => plan.holdings.map((h) => [h.listingId, h.weightBps]);

const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** The optimizer's side of a run, for the record: its plan, views and risk. */
function storedQuant(ctx: RunContext, o: TierOutcome) {
  if (!o.quant) return null;
  const { model, plan } = o.quant;
  const symbol = (id: number) => ctx.market.byId.get(id)?.symbol ?? `#${id}`;
  // Of the optimizer's own plan; the rules-based one that stands without it has its own record.
  const risk = plan && planRisk(plan, model, ctx.market.weekly);
  return {
    riskAversion: round4(model.riskAversion),
    shrinkage: round4(model.shrinkage),
    weeks: model.observations,
    lines: plan?.holdings.map((h) => ({ symbol: h.symbol, weightBps: h.weightBps })) ?? null,
    views: model.views.map((v) => ({
      source: v.source,
      symbol: symbol(v.listingId),
      excess: round4(v.excess),
      confidence: round4(v.confidence),
    })),
    risk: risk && {
      volatility: round4(risk.volatility),
      cvar95Week: round4(risk.cvar95Week),
      maxDrawdown: round4(risk.maxDrawdown),
      weeks: risk.drawdownWeeks,
    },
  };
}

function runStatus(llm: LlmUse): { status: "ok" | "skipped"; skipReason: string | null } {
  if (!llm.used && llm.stop) return { status: "skipped", skipReason: llm.stop };
  return { status: "ok", skipReason: null };
}

/**
 * First in the batch that saves a run: fails it whole, through the column's
 * NOT NULL, unless the run is still open. One past `STALE_RUN_MS` was already
 * reported as failed, and a newer run may have saved its own plan since.
 */
function stillOpen(analysisId: number, at: number) {
  const open = and(
    eq(investAnalyses.status, "running"),
    gt(investAnalyses.startedAt, new Date(at - STALE_RUN_MS)),
  );
  return db
    .update(investAnalyses)
    .set({ status: sql`CASE WHEN ${open} THEN 'running' END` })
    .where(eq(investAnalyses.id, analysisId));
}

async function persist(
  ctx: RunContext,
  outcomes: readonly TierOutcome[],
  llm: LlmUse,
  digest: string | null,
  read: { views: Views | null; registry: Registry },
  usage: RunUsage,
  clock: () => number,
): Promise<void> {
  const { views } = read;
  const at = new Date(ctx.now);
  const blocked = new Set(
    ctx.inputs.universe.filter((u) => u.blocked !== null).map((u) => u.listingId),
  );
  const statements: BatchItem<"sqlite">[] = [];
  const newRows: NewRecommendation[] = [];
  const decisions = new Map<Tier, StabilityDecision>();
  for (const o of outcomes) {
    const rows = ctx.current.get(o.tier) ?? [];
    const decision = decideStability(
      rows,
      o.plan,
      blocked,
      valueOfSwitch(ctx, o, rows),
      ctx.summarized.has(o.tier),
    );
    decisions.set(o.tier, decision);
    const previousId = rows[0]?.analysisId ?? null;
    if (decision.action === "keep") {
      statements.push(
        db.insert(investJournal).values({
          userId: ctx.userId,
          type: "reconfirmed",
          analysisId: ctx.analysisId,
          payloadJson: JSON.stringify({
            tier: o.tier,
            keptAnalysisId: previousId,
            movedBps: decision.movedBps,
            origin: o.plan.origin,
            ...(decision.notWorthIt && {
              gainBps: Math.round(decision.notWorthIt.gainBps),
              costBps: Math.round(decision.notWorthIt.costBps),
            }),
          }),
          createdAt: at,
        }),
      );
      continue;
    }
    if (previousId !== null) {
      statements.push(
        db
          .update(investRecommendations)
          .set({ status: "superseded", statusAt: at })
          .where(
            and(
              eq(investRecommendations.userId, ctx.userId),
              eq(investRecommendations.tier, o.tier),
              eq(investRecommendations.analysisId, previousId),
              eq(investRecommendations.status, "active"),
            ),
          ),
      );
    }
    newRows.push(...recommendationRows(ctx, o, views, at));
  }
  if (newRows.length > 0) statements.push(db.insert(investRecommendations).values(newRows));

  const { status, skipReason } = runStatus(llm);
  const prompts = outcomes.flatMap((o) => (o.explained?.prompt ? [o.explained.prompt] : []));
  const inputsJson = JSON.stringify({
    v: 2,
    today: ctx.inputs.today,
    home: ctx.inputs.home,
    language: ctx.language,
    tier: ctx.inputs.tierChoice.tier,
    regime: ctx.market.facts.map((f) => f.text),
    data: ctx.market.data,
    calibration: ctx.calibration,
    cma: {
      source: ctx.inputs.cma.source,
      asOf: ctx.inputs.cma.asOf,
      sleeves: ctx.inputs.cma.sleeves,
    },
    tiers: byTier(outcomes, (o) => ({
      candidates: o.candidates.map((c) => c.symbol),
      prompt: o.explained?.prompt ? capText(o.explained.prompt, MAX_STORED_PROMPT_CHARS) : null,
      quant: storedQuant(ctx, o),
    })),
  });
  const repairsOf = (o: TierOutcome) =>
    (o.explained?.repairs ?? 0) + (o.critique?.repaired ? 1 : 0);
  const tiersPayload = byTier(outcomes, (o) => {
    const d = decisions.get(o.tier);
    return {
      origin: o.plan.origin,
      decision: d?.action ?? null,
      reason: d?.action === "replace" ? d.reason : null,
      movedBps: d?.movedBps ?? 0,
      repairs: repairsOf(o),
      error: o.error,
    };
  });
  statements.push(
    db.insert(investJournal).values({
      userId: ctx.userId,
      type: "analysis_run",
      analysisId: ctx.analysisId,
      payloadJson: JSON.stringify({ status, skipReason, tiers: tiersPayload }),
      createdAt: at,
    }),
    db
      .update(investAnalyses)
      .set({
        status,
        skipReason,
        provider: llm.info?.provider ?? null,
        model: llm.info?.model ?? null,
        modelDigest: digest,
        promptHash: prompts.length > 0 ? sha256(prompts.join("\n\u0000\n")) : null,
        inputsHash: sha256(inputsJson),
        inputsJson,
        baselineJson: JSON.stringify(
          byTier(outcomes, (o) => ({
            lines: o.baseline.lines.map((l) => ({
              sleeve: l.sleeve,
              listingId: l.pick?.item.listingId ?? null,
              symbol: l.pick?.item.symbol ?? null,
              weightBps: l.weightBps,
              reasons: l.pick?.reasons ?? [],
            })),
            missing: o.baseline.missing,
          })),
        ),
        outputJson: JSON.stringify({
          ...byTier(outcomes, (o) => ({
            origin: o.plan.origin,
            summary: o.plan.summary,
            continuity: o.plan.continuity,
            rated: o.rated,
            plans: { code: storedPlan(o.codePlan), final: storedPlan(o.plan) },
            claims: storedClaims(o),
            answer: storedAnswer(o.explained?.answer),
          })),
          ...storedViews(read),
        }),
        validationJson: JSON.stringify(
          byTier(outcomes, (o) => ({
            ...tiersPayload[o.tier],
            ...storedChange(ctx, o, decisions.get(o.tier)),
            issues: [...(o.explained?.issues ?? []), ...(o.critique?.issues ?? [])],
            notes: o.explained?.notes ?? [],
            critic: o.critique && {
              checked: o.critique.checked,
              rejected: o.critique.rejected,
              dropped: o.critique.dropped,
            },
          })),
        ),
        repairs: outcomes.reduce((s, o) => s + repairsOf(o), 0),
        usageJson: usage.calls > 0 ? JSON.stringify(usage) : null,
        finishedAt: new Date(Math.max(ctx.now, Date.now())),
      })
      .where(eq(investAnalyses.id, ctx.analysisId)),
  );
  try {
    await db.batch([stillOpen(ctx.analysisId, clock()), ...statements]);
  } catch (err) {
    if (failedStillOpen(err)) throw new RunClosed();
    throw err;
  }
}

/** The run was no longer open when it came to save, so nothing was saved. */
class RunClosed extends Error {
  constructor() {
    super("the run was closed before it could save");
    this.name = "RunClosed";
  }
}

/** The error is `stillOpen`'s NOT NULL refusal, anywhere in its cause chain. */
function failedStillOpen(err: unknown): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    if (e.message.includes("NOT NULL constraint failed: invest_analyses.status")) return true;
  }
  return false;
}

/**
 * The log line for a run that couldn't save: past `STALE_RUN_MS` (the machine
 * slept, or a call hung), or closed meanwhile by a run that took its place.
 * Says so plainly instead of the database's constraint error.
 */
export function closedRunMessage(analysisId: number, elapsedMs: number): string {
  const minutes = Math.round(elapsedMs / 60_000);
  return elapsedMs >= STALE_RUN_MS
    ? `[investments] analysis ${analysisId} not saved: it ran ${minutes} min, past the ${STALE_RUN_MS / 60_000}-min limit (the machine may have slept)`
    : `[investments] analysis ${analysisId} not saved: it was closed after ${minutes} min, before it could save`;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface RunOptions {
  userId: number;
  analysisId: number;
  /** False when the user chose not to send this analysis to a cloud model. */
  useLlm: boolean;
  now?: number;
}

/** Seams for tests; production uses the defaults. */
export interface RunDeps {
  provider?: MarketDataProvider | null;
  resolveModel?: (userId: number, purpose: LlmPurpose) => Promise<LlmHandle>;
  modelInfo?: (userId: number) => Promise<ProviderInfo>;
  /** The model the user may use now; asked again before every call. */
  allowedModel?: (userId: number) => Promise<ProviderInfo>;
  modelDigest?: (info: ProviderInfo) => Promise<string | null>;
  newsFetch?: typeof fetch;
  /** Macro series (ECB, FRED) and filings (SEC EDGAR). */
  dataFetch?: typeof fetch;
}

async function languageOf(userId: number): Promise<"en" | "es"> {
  const [row] = await db
    .select({ language: users.language })
    .from(users)
    .where(eq(users.id, userId));
  return row?.language === "en" ? "en" : "es";
}

function initialStop(opts: RunOptions, inputs: AnalysisInputs): LlmStop | null {
  if (!opts.useLlm) return "llm_off";
  // Nothing to invest and nothing held: a model review would change nothing.
  if (inputs.sizing.guard && inputs.holdings.length === 0) return inputs.sizing.guard;
  return null;
}

async function execute(
  opts: RunOptions,
  deps: RunDeps,
  now: number,
  clock: () => number,
): Promise<void> {
  const { userId, analysisId } = opts;
  const deadline = AbortSignal.timeout(MODEL_TIME_MS);
  steps.set(analysisId, "market_data");
  await ensureUniverse();
  const base = deps.provider === undefined ? marketData() : deps.provider;
  const { provider, budget } = base ? await budgeted(base, now) : { provider: null, budget: null };
  const refresh = await refreshMarket(userId, provider, now);
  // Public data that no provider quota limits: each skipped while fresh, never fatal.
  await refreshMacro(now, { fetchImpl: deps.dataFetch }).catch((err) => {
    console.warn("[investments] macro refresh failed:", redact(String(err)));
  });
  const inputs = await loadAnalysisInputs(userId, now);
  await refreshFundamentals(
    inputs.universe
      .filter((u) => u.vehicle === "stock" && u.metadataSource === "seed")
      .map((u) => ({ securityId: u.securityId, symbol: u.symbol })),
    now,
    { fetchImpl: deps.dataFetch },
  );
  const market = await buildMarket(inputs, refresh);
  const llm: LlmUse = { stop: initialStop(opts, inputs), info: null, used: false };

  steps.set(analysisId, "news");
  const feeds = llm.stop ? [] : await refreshFeeds(market, now, deps.newsFetch);
  const model = await (deps.modelInfo ?? modelInfoForUser)(userId);
  const current = await currentPlanRows(userId);
  const ctx: RunContext = {
    userId,
    analysisId,
    now,
    language: await languageOf(userId),
    inputs,
    market,
    current,
    summarized: await summarizedTiers(current),
    memory: await loadMemory(userId, now),
    decisions: await loadDecisions(userId, DISMISSED_DAYS, now),
    calibration: await loadCalibration(
      userId,
      model,
      { universe: inputs.universe, series: market.totals, today: inputs.today },
      now,
    ),
  };
  const drafts = TIERS.map((tier) => draftTier(ctx, tier));
  const news: NewsDesk = llm.stop
    ? { general: [], company: new Map() }
    : await loadNews(feeds, drafts, now);
  const meter = usageMeter();
  const resolve = deps.resolveModel ?? resolveModelForUser;
  const allowedModel = deps.allowedModel ?? allowedModelForUser;
  const sameModel = (info: ProviderInfo) => {
    if (info.provider !== model.provider || info.model !== model.model) throw new ModelChanged();
  };
  const stages: StageContext = {
    model,
    meter,
    deadline,
    confirm: async () => {
      if (clock() - now >= MODEL_TIME_MS) throw new OutOfTime();
      sameModel(await allowedModel(userId));
    },
    numCtx: env().INVEST_LLM_NUM_CTX,
    resolve: async (purpose) => {
      const handle = await resolve(userId, purpose);
      sameModel(handle.info);
      llm.info ??= handle.info;
      return handle;
    },
  };
  const { outcomes, views, registry } = await advise(ctx, drafts, llm, { stages, news }, (step) =>
    steps.set(analysisId, step),
  );

  steps.set(analysisId, "saving");
  const digest = llm.info
    ? await (deps.modelDigest ?? ((info) => ollamaDigest(info)))(llm.info)
    : null;
  // Before the run is stored, so its record counts these calls too. They're at
  // most three and may spend the reserve: on a small plan the refresh has
  // usually used up the rest, and no proposal would ever be checked.
  const known = new Set(inputs.universe.map((u) => u.symbol));
  const proposals = collectProposals(
    outcomes.map((o) => ({ tier: o.tier, answer: o.explained?.answer })),
    known,
  );
  let checked: CheckedProposal[] = [];
  if (base && proposals.length > 0) {
    const check = await budgeted(base, now, { useReserve: true });
    checked = await checkProposals(proposals, check.provider);
    if (budget) {
      const callsUsed = budget.used + (check.budget?.used ?? 0);
      market.data = { ...market.data, callsUsed, callsLeft: budget.left };
    }
  }
  await persist(ctx, outcomes, llm, digest, { views, registry }, meter.total(), clock);
  // Only now: a run that was closed meanwhile throws above, and proposes nothing.
  await storeProposals(userId, checked, now);
}

/**
 * Runs the analysis for a row from `startAnalysisRow`. Never throws: a
 * failure is logged (redacted) and stored as a failed run.
 */
export async function runAnalysis(opts: RunOptions, deps: RunDeps = {}): Promise<void> {
  const began = Date.now();
  const now = opts.now ?? began;
  // The run's own time: `now` stays fixed for the data, this moves on.
  const clock = () => now + Date.now() - began;
  try {
    await execute(opts, deps, now, clock);
  } catch (err) {
    if (err instanceof RunClosed) console.warn(closedRunMessage(opts.analysisId, clock() - now));
    else console.error("[investments] analysis failed:", redact(errorText(err)));
    try {
      await db
        .update(investAnalyses)
        .set({
          status: "failed",
          skipReason: clock() - now >= STALE_RUN_MS ? "timed_out" : "error",
          finishedAt: new Date(Math.max(now, Date.now())),
        })
        .where(and(eq(investAnalyses.id, opts.analysisId), eq(investAnalyses.status, "running")));
    } catch {
      // The database itself is failing; the row times out on the next start.
    }
  } finally {
    steps.delete(opts.analysisId);
  }
}
