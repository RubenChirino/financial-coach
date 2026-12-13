import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db/client";
import { investAnalyses, investJournal, investRecommendations, users } from "@/db/schema";
import { env } from "@/lib/env";
import {
  LlmBadAnswer,
  type LlmHandle,
  LlmPromptTooLong,
  llmRefusalCode,
  modelDigest as ollamaDigest,
  resolveModelForUser,
} from "@/lib/llm/gateway";
import type { ProviderInfo } from "@/lib/llm/provider";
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
import { macroLines } from "../macro/lines";
import { refreshMacro } from "../macro/refresh";
import { loadDecisions, loadMemory, type MemoryEvent } from "../memory";
import { memoryPromptLines } from "../memory-digest";
import {
  companyFeed,
  defaultFeeds,
  feedsFor,
  type Headline,
  type NewsFeed,
  recentHeadlines,
  refreshNews,
} from "../news";
import { collectProposals, stageProposals } from "../proposals";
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
  type Candidate,
  type CandidateSource,
  rankSatellites,
  selectCandidates,
} from "./candidates";
import { positionCosts } from "./costs";
import { type CurrentRecRow, currentPlanRows } from "./current";
import { scoreFactors } from "./factors";
import {
  baselineItems,
  completeness,
  completenessLine,
  type DataCompleteness,
  isFresh,
} from "./freshness";
import { type AnalysisInputs, loadAnalysisInputs, type UniverseListing } from "./inputs";
import { netOrders, ordersFor, planLines } from "./plans";
import {
  buildPrompt,
  type PromptFinances,
  type PromptHolding,
  type PromptInput,
  repairPrompt,
  sha256,
} from "./prompt";
import {
  buildQuant,
  DISMISSED_DAYS,
  dismissedSymbols,
  planRisk,
  type QuantResult,
  quantLines,
  switchValue,
} from "./quant";
import { type MixRisk, type WeeklyLevels, weeklyLevels } from "./risk";
import { AnalysisAnswer } from "./schema";
import { decideStability, type StabilityDecision } from "./stability";
import { refreshUniverse } from "./universe-refresh";
import {
  baselinePlan,
  CASH_SYMBOL,
  type Issue,
  type ResolvedSource,
  type TierPlan,
  type ValidateContext,
  type ValidationNote,
  validateAnswer,
} from "./validate";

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
 *  4. Per tier: the rules-based baseline; the quant plan the optimizer makes
 *     of it (`quant.ts`), when there is enough history; then, when a model may
 *     be used, one structured call with up to two repairs, checked by
 *     `validateAnswer`. An answer that never passes leaves the tier on its
 *     quant plan, or on the baseline without one.
 *  5. Stability decides, per tier, whether the new plan replaces the current
 *     one or the run only reconfirms it: a move has to pay for its costs.
 *  6. Everything is written in one batch: the analysis row (with what the
 *     model was shown and answered), superseded and new recommendations, and
 *     the journal.
 *
 * A model refusal (no cloud consent, quota) or an unreachable model stops
 * the model for the rest of the run; the tiers left keep the plan code made.
 */

/** A running row older than this is a run that died (a restart): it is closed as failed. */
export const STALE_RUN_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const SEED = 7_919;
const TEMPERATURE = 0.1;
const MAX_OUTPUT_TOKENS = 2_500;
const MAX_REPAIRS = 2;
const HEADLINE_DAYS = 14;
const MAX_HEADLINES = 40;
/** Used once when the full prompt doesn't fit the model's context. */
const SMALL_CANDIDATES = 12;
const SMALL_HEADLINES = 20;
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

export type AnalysisStep = "market_data" | "news" | Tier | "saving";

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
  regime: string[];
  /** Every recommendable listing was refreshed (a provider, no fatal error). */
  complete: boolean;
  data: DataReport;
  /** Week-by-week home-currency total return levels: what the risk model reads. */
  weekly: Map<number, WeeklyLevels>;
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

/** Market-wide context for the prompt, in English. Public data only. */
export function regimeLines(input: RegimeInput): string[] {
  const lines: string[] = [];
  const s = input.bench?.stats;
  if (input.bench && s) {
    const parts = [
      ...(s.returns.m1 !== null ? [`1m ${signedPct(s.returns.m1)}`] : []),
      ...(s.returns.y1 !== null ? [`1y ${signedPct(s.returns.y1)}`] : []),
      ...(s.sma200Gap !== null
        ? [
            `${Math.abs(s.sma200Gap * 100).toFixed(1)}% ${s.sma200Gap >= 0 ? "above" : "below"} its 200-day average`,
          ]
        : []),
    ];
    if (parts.length > 0) {
      lines.push(`${input.bench.symbol} (core equity, in ${input.home}): ${parts.join(", ")}`);
    }
  }
  if (input.vix !== null && Number.isFinite(input.vix)) lines.push(`VIX ${input.vix.toFixed(1)}`);
  if (input.eurUsd) {
    const { now, monthAgo } = input.eurUsd;
    const change = monthAgo ? ` (1m ${signedPct(now / monthAgo - 1)})` : "";
    lines.push(`EUR/USD ${now.toFixed(4)}${change}`);
  }
  if (input.breadth && input.breadth.total >= 5) {
    const share = Math.round((input.breadth.above / input.breadth.total) * 100);
    lines.push(
      `breadth: ${share}% of ${input.breadth.total} equity instruments above their 200-day average`,
    );
  }
  return lines;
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
    return f ? { ...f, earningsYield: earningsYield(f, u.price, u.quoteCurrency) } : null;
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
  const regime = regimeLines({
    home,
    bench: bench ? { symbol: bench.symbol, stats: stats.get(bench.listingId) ?? null } : null,
    vix: vix?.price ?? null,
    eurUsd: eurNow ? { now: eurNow, monthAgo: eurBefore } : null,
    breadth: {
      above: equities.filter((s) => (s.stats?.sma200Gap ?? 0) > 0).length,
      total: equities.length,
    },
  });
  regime.push(...macroLines(inputs.macro));
  const dataLine = completenessLine(data);
  if (dataLine) regime.push(dataLine);
  return {
    sources,
    byId: new Map(sources.map((s) => [s.listingId, s])),
    regime,
    complete: refresh.complete,
    data: { ...data, callsUsed: refresh.callsUsed, callsLeft: refresh.callsLeft },
    weekly: new Map([...series].map(([id, s]) => [id, weeklyLevels(s.total)])),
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

/** Headlines about a tier's candidates, newest first, without repeats. */
async function tierHeadlines(
  feeds: readonly NewsFeed[],
  candidates: readonly Candidate[],
  now: number,
): Promise<Headline[]> {
  const exposures = new Set(candidates.flatMap((c) => (c.exposureKey ? [c.exposureKey] : [])));
  const general = feedsFor(feeds, exposures).filter((f) => f.securityId === undefined);
  return recentHeadlines({
    feedIds: general.map((f) => f.id),
    securityIds: candidates.filter((c) => c.kind === "stock").map((c) => c.securityId),
    sinceMs: now - HEADLINE_DAYS * DAY_MS,
    limit: MAX_HEADLINES,
  });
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
  | SizingGuard;

export type TierError = "prompt_too_long" | "invalid_answer" | LlmStop;

interface TierOutcome {
  tier: Tier;
  baseline: Baseline;
  /** The risk model and the optimizer's plan; null without enough history. */
  quant: QuantResult | null;
  plan: TierPlan;
  candidates: Candidate[];
  headlines: ResolvedSource[];
  prompt: string | null;
  answer: unknown;
  repairs: number;
  issues: Issue[];
  notes: ValidationNote[];
  error: TierError | null;
}

export interface Refined {
  plan: TierPlan | null;
  candidates: Candidate[];
  headlines: ResolvedSource[];
  prompt: string;
  answer: unknown;
  repairs: number;
  issues: Issue[];
  notes: ValidationNote[];
  error: "prompt_too_long" | "invalid_answer" | null;
}

export interface RefineInput {
  llm: LlmHandle;
  base: Omit<PromptInput, "candidates" | "headlines">;
  baseline: Baseline;
  numCtx: number;
  now: number;
}

/** One call plus up to two repairs on one candidate and headline list. */
async function attempt(
  input: RefineInput,
  candidates: Candidate[],
  headlines: readonly Headline[],
): Promise<Refined> {
  const resolved = headlines.map(
    (h, i): ResolvedSource => ({
      id: `N${i + 1}`,
      title: h.title,
      url: h.url,
      publisher: h.publisher,
      publishedAt: h.publishedAt,
    }),
  );
  const built = buildPrompt({
    ...input.base,
    candidates,
    headlines: resolved.map((h) => ({
      id: h.id,
      title: h.title,
      publisher: h.publisher,
      ageDays: (input.now - h.publishedAt) / DAY_MS,
    })),
  });
  const ctx: ValidateContext = {
    spec: input.base.spec,
    candidates,
    baseline: input.baseline,
    headlines: new Map(resolved.map((h) => [h.id, h])),
  };
  const done = (
    plan: TierPlan | null,
    rest: Omit<Refined, "plan" | "candidates" | "headlines" | "prompt">,
  ) => ({
    plan,
    candidates,
    headlines: resolved,
    prompt: built.prompt,
    ...rest,
  });

  const notes: ValidationNote[] = [];
  let prompt = built.prompt;
  let issues: Issue[] = [];
  let answer: unknown = null;
  for (let round = 0; round <= MAX_REPAIRS; round++) {
    let parsed: AnalysisAnswer | null = null;
    try {
      parsed = await input.llm.generateStructured({
        instructions: built.instructions,
        prompt,
        schema: AnalysisAnswer,
        temperature: TEMPERATURE,
        seed: SEED,
        numCtx: input.numCtx,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        maxRetries: 1,
      });
    } catch (err) {
      // A repair prompt (the answer echoed back) can outgrow the window the first one fit.
      if (err instanceof LlmPromptTooLong && round > 0) {
        return done(null, { answer, repairs: round - 1, issues, notes, error: "invalid_answer" });
      }
      if (!(err instanceof LlmBadAnswer)) throw err;
      answer = err.text;
      issues = [{ code: "invalid_answer", detail: "The answer was not JSON matching the schema." }];
    }
    if (parsed) {
      answer = parsed;
      const result = validateAnswer(parsed, ctx);
      notes.push(...result.notes);
      if (result.ok)
        return done(result.plan, { answer, repairs: round, issues: [], notes, error: null });
      issues = result.issues;
    }
    if (round < MAX_REPAIRS) prompt = repairPrompt(built.prompt, answer, issues);
  }
  return done(null, { answer, repairs: MAX_REPAIRS, issues, notes, error: "invalid_answer" });
}

/**
 * Fewer candidates for a small context: the funds of the rules-based and the
 * optimizer's plans first. The optimizer's plan is only shown when all of it
 * is still there, or the model would be told to keep a fund it can't name.
 */
export function shortlist(
  candidates: readonly Candidate[],
  quant: PromptInput["quant"],
): { fewer: Candidate[]; quant: PromptInput["quant"] } {
  const planned = new Set(quant?.lines.map((l) => l.symbol).filter((s) => s !== CASH_SYMBOL));
  const first = (c: Candidate) => c.baseline || planned.has(c.symbol);
  const kept = new Set(
    [...candidates.filter(first), ...candidates.filter((c) => !first(c))].slice(
      0,
      SMALL_CANDIDATES,
    ),
  );
  const fewer = candidates.filter((c) => kept.has(c));
  const symbols = new Set(fewer.map((c) => c.symbol));
  return { fewer, quant: [...planned].every((s) => symbols.has(s)) ? quant : null };
}

/**
 * The model's plan for a tier, retrying once with less input when the prompt
 * doesn't fit. Exported for `pnpm eval:invest`.
 */
export async function refineTier(
  input: RefineInput,
  candidates: Candidate[],
  headlines: readonly Headline[],
): Promise<Refined> {
  try {
    return await attempt(input, candidates, headlines);
  } catch (err) {
    if (!(err instanceof LlmPromptTooLong)) throw err;
  }
  const { fewer, quant } = shortlist(candidates, input.base.quant);
  try {
    return await attempt(
      { ...input, base: { ...input.base, quant } },
      fewer,
      headlines.slice(0, SMALL_HEADLINES),
    );
  } catch (err) {
    if (!(err instanceof LlmPromptTooLong)) throw err;
    return {
      plan: null,
      candidates: fewer,
      headlines: [],
      prompt: "",
      answer: null,
      repairs: 0,
      issues: [],
      notes: [],
      error: "prompt_too_long",
    };
  }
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

function baselineForPrompt(baseline: Baseline): PromptHolding[] {
  return baseline.lines.map((l) => ({
    symbol: l.pick?.item.symbol ?? CASH_SYMBOL,
    sleeve: l.sleeve,
    weightPct: l.weightBps / 100,
  }));
}

const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;

function quantForPrompt(quant: QuantResult | null, market: Market): PromptInput["quant"] {
  if (!quant?.plan) return null;
  const risk = planRisk(quant.plan, quant.model, market.weekly);
  return {
    lines: [
      ...quant.plan.holdings.map((h) => ({
        symbol: h.symbol,
        sleeve: h.sleeve,
        weightPct: h.weightBps / 100,
      })),
      { symbol: CASH_SYMBOL, sleeve: "cash" as const, weightPct: quant.plan.cashBps / 100 },
    ],
    risk: risk ? riskLine(risk) : null,
  };
}

/** "volatility 9.1%/y, …": the mix's risk in plain numbers, for the prompt. */
function riskLine(r: MixRisk): string {
  return [
    `volatility ${pct1(r.volatility)}/y`,
    `average of the worst 5% of weeks -${pct1(r.cvar95Week)}`,
    `worst fall in the last ${r.drawdownWeeks} weeks -${pct1(r.maxDrawdown)}`,
  ].join(", ");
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
  feeds: readonly NewsFeed[];
  current: Map<Tier, CurrentRecRow[]>;
  memory: MemoryEvent[];
  /** Every dismissal and purchase that can still rule an instrument out. */
  decisions: MemoryEvent[];
  resolveModel: (userId: number) => Promise<LlmHandle>;
}

interface LlmUse {
  stop: LlmStop | null;
  info: ProviderInfo | null;
  /** At least one tier got a model plan. */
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

function promptBase(
  ctx: RunContext,
  tier: Tier,
  baseline: Baseline,
  quant: QuantResult | null,
): RefineInput["base"] {
  const { inputs, market } = ctx;
  const p = inputs.profile;
  return {
    tier,
    spec: TIER_SPECS[tier],
    language: ctx.language,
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
    holdings: holdingsForPrompt(inputs, market.byId),
    baseline: baselineForPrompt(baseline),
    quant: quantForPrompt(quant, market),
    previous: previousForPrompt(ctx.current.get(tier) ?? []),
    memory: memoryPromptLines(ctx.memory, tier),
    regime: market.regime,
  };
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
  });
}

async function analyzeTier(ctx: RunContext, tier: Tier, llm: LlmUse): Promise<TierOutcome> {
  const opts = baselineOptions(ctx.inputs);
  const baseline = buildBaseline(
    tier,
    baselineItems(ctx.market.sources, ctx.inputs.today, opts),
    opts,
  );
  const candidates = selectCandidates(tier, ctx.market.sources, baseline, opts);
  const quant = quantFor(ctx, tier, baseline, candidates);
  const outcome: TierOutcome = {
    tier,
    baseline,
    quant,
    plan: quant?.plan ?? baselinePlan(baseline, ctx.market.byId),
    candidates: [],
    headlines: [],
    prompt: null,
    answer: null,
    repairs: 0,
    issues: [],
    notes: [],
    error: llm.stop,
  };
  if (llm.stop) return outcome;

  const headlines = await tierHeadlines(ctx.feeds, candidates, ctx.now);
  try {
    const handle = await ctx.resolveModel(ctx.userId);
    llm.info ??= handle.info;
    const refined = await refineTier(
      {
        llm: handle,
        base: promptBase(ctx, tier, baseline, quant),
        baseline,
        numCtx: env().INVEST_LLM_NUM_CTX,
        now: ctx.now,
      },
      candidates,
      headlines,
    );
    Object.assign(outcome, refined, {
      plan: refined.plan ?? outcome.plan,
      prompt: refined.prompt || null,
    });
    if (refined.plan) llm.used = true;
  } catch (err) {
    const refusal = llmRefusalCode(err);
    if (!refusal) {
      // Usually just a stopped local model: the message says enough.
      console.warn(
        "[investments] the model failed; the rest of the run uses the plans code made:",
        redact(err instanceof Error ? err.message : String(err)),
      );
    }
    llm.stop = refusal ?? "llm_unavailable";
    outcome.error = llm.stop;
  }
  return outcome;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

type NewRecommendation = typeof investRecommendations.$inferInsert;

/** The risk of the plan a tier ends with, whoever made it. */
function outcomeRisk(ctx: RunContext, o: TierOutcome): MixRisk | null {
  return o.quant ? planRisk(o.plan, o.quant.model, ctx.market.weekly) : null;
}

function recommendationRows(ctx: RunContext, o: TierOutcome, at: Date): NewRecommendation[] {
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

const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** The optimizer's side of a run, for the record: its plan, views and risk. */
function storedQuant(ctx: RunContext, o: TierOutcome) {
  if (!o.quant) return null;
  const { model, plan } = o.quant;
  const symbol = (id: number) => ctx.market.byId.get(id)?.symbol ?? `#${id}`;
  // Of the optimizer's own weights, which the model may have changed since.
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

async function persist(
  ctx: RunContext,
  outcomes: readonly TierOutcome[],
  llm: LlmUse,
  digest: string | null,
): Promise<void> {
  const at = new Date(ctx.now);
  const blocked = new Set(
    ctx.inputs.universe.filter((u) => u.blocked !== null).map((u) => u.listingId),
  );
  const statements: BatchItem<"sqlite">[] = [];
  const newRows: NewRecommendation[] = [];
  const decisions = new Map<Tier, StabilityDecision>();
  for (const o of outcomes) {
    const rows = ctx.current.get(o.tier) ?? [];
    const decision = decideStability(rows, o.plan, blocked, valueOfSwitch(ctx, o, rows));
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
    newRows.push(...recommendationRows(ctx, o, at));
  }
  if (newRows.length > 0) statements.push(db.insert(investRecommendations).values(newRows));

  const { status, skipReason } = runStatus(llm);
  const prompts = outcomes.flatMap((o) => (o.prompt ? [o.prompt] : []));
  const inputsJson = JSON.stringify({
    v: 1,
    today: ctx.inputs.today,
    home: ctx.inputs.home,
    language: ctx.language,
    tier: ctx.inputs.tierChoice.tier,
    regime: ctx.market.regime,
    data: ctx.market.data,
    cma: {
      source: ctx.inputs.cma.source,
      asOf: ctx.inputs.cma.asOf,
      sleeves: ctx.inputs.cma.sleeves,
    },
    tiers: byTier(outcomes, (o) => ({
      candidates: o.candidates.map((c) => c.symbol),
      headlines: o.headlines.map((h) => ({ id: h.id, url: h.url })),
      prompt: o.prompt ? capText(o.prompt, MAX_STORED_PROMPT_CHARS) : null,
      quant: storedQuant(ctx, o),
    })),
  });
  const tiersPayload = byTier(outcomes, (o) => {
    const d = decisions.get(o.tier);
    return {
      origin: o.plan.origin,
      decision: d?.action ?? null,
      reason: d?.action === "replace" ? d.reason : null,
      movedBps: d?.movedBps ?? 0,
      repairs: o.repairs,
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
        outputJson: JSON.stringify(
          byTier(outcomes, (o) => ({
            origin: o.plan.origin,
            summary: o.plan.summary,
            continuity: o.plan.continuity,
            answer: storedAnswer(o.answer),
          })),
        ),
        validationJson: JSON.stringify(
          byTier(outcomes, (o) => ({
            ...tiersPayload[o.tier],
            issues: o.issues,
            notes: o.notes,
          })),
        ),
        repairs: outcomes.reduce((s, o) => s + o.repairs, 0),
        finishedAt: new Date(Math.max(ctx.now, Date.now())),
      })
      .where(eq(investAnalyses.id, ctx.analysisId)),
  );
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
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
  resolveModel?: (userId: number) => Promise<LlmHandle>;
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

async function execute(opts: RunOptions, deps: RunDeps, now: number): Promise<void> {
  const { userId, analysisId } = opts;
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
  const ctx: RunContext = {
    userId,
    analysisId,
    now,
    language: await languageOf(userId),
    inputs,
    market,
    feeds,
    current: await currentPlanRows(userId),
    memory: await loadMemory(userId, now),
    decisions: await loadDecisions(userId, DISMISSED_DAYS, now),
    resolveModel: deps.resolveModel ?? ((id) => resolveModelForUser(id, "invest-analysis")),
  };
  const outcomes: TierOutcome[] = [];
  for (const tier of TIERS) {
    steps.set(analysisId, tier);
    outcomes.push(await analyzeTier(ctx, tier, llm));
  }

  steps.set(analysisId, "saving");
  const digest = llm.info
    ? await (deps.modelDigest ?? ((info) => ollamaDigest(info)))(llm.info)
    : null;
  // Before the run is stored, so its record counts these calls too. They're at
  // most three and may spend the reserve: on a small plan the refresh has
  // usually used up the rest, and no proposal would ever be checked.
  const known = new Set(inputs.universe.map((u) => u.symbol));
  const proposals = collectProposals(outcomes, known);
  if (base && proposals.length > 0) {
    const check = await budgeted(base, now, { useReserve: true });
    await stageProposals(userId, proposals, check.provider, now);
    if (budget) {
      const callsUsed = budget.used + (check.budget?.used ?? 0);
      market.data = { ...market.data, callsUsed, callsLeft: budget.left };
    }
  }
  await persist(ctx, outcomes, llm, digest);
}

/**
 * Runs the analysis for a row from `startAnalysisRow`. Never throws: a
 * failure is logged (redacted) and stored as a failed run.
 */
export async function runAnalysis(opts: RunOptions, deps: RunDeps = {}): Promise<void> {
  const now = opts.now ?? Date.now();
  try {
    await execute(opts, deps, now);
  } catch (err) {
    console.error("[investments] analysis failed:", redact(errorText(err)));
    try {
      await db
        .update(investAnalyses)
        .set({
          status: "failed",
          skipReason: "error",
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
