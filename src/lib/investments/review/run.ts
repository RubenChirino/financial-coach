import "server-only";

import { and, desc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db/client";
import { investAlerts, investAnalyses, investJournal, investListings } from "@/db/schema";
import { env } from "@/lib/env";
import {
  allowedModelForUser,
  LlmBadAnswer,
  type LlmHandle,
  LlmPromptTooLong,
  type LlmRefusalCode,
  llmRefusalCode,
  modelDigest as ollamaDigest,
  recheckEachSend,
  resolveModelForUser,
} from "@/lib/llm/gateway";
import type { ProviderInfo } from "@/lib/llm/provider";
import { type AlertDraft, type AlertFact, type JournalDraft, syncAlerts } from "../alerts";
import { repairPrompt, sha256 } from "../analysis/prompt";
import type { StatKey, StatValue } from "../analysis/stat-keys";
import type { ResolvedSource } from "../analysis/validate";
import { marketData } from "../config";
import type { Headline } from "../news";
import { budgeted } from "../providers/budget";
import { redact } from "../providers/http";
import type { MarketDataProvider } from "../providers/market-data";
import {
  isFatal,
  issueFor,
  LEAN_ACTIONS_MAX_AGE_MS,
  refreshForUser,
  refreshListing,
} from "../refresh";
import { capText } from "../text";
import { ALERT_KINDS, type AlertKind, type AlertSeverity } from "../types";
import { MARKET_EVENT_EVERY_MS, marketReasons, newMoneyGroups, VIX_SYMBOL } from "./market";
import { buildReviewPrompt, type ReviewHolding } from "./prompt";
import { ReviewAnswer } from "./schema";
import { type HeldSignal, loadReviewSnapshot, type ReviewSnapshot } from "./signals";
import {
  driftFrom,
  type ExitTrigger,
  isRiskHeadline,
  type Severity,
  severityOf,
  type Trigger,
} from "./triggers";
import {
  type ReviewDecision,
  type ReviewIssue,
  type ReviewTarget,
  validateReview,
} from "./validate";

/**
 * One review of what the user holds: the monitoring half of the advisor.
 *
 *  1. Prices are brought up to date (each step skipped while fresh), then
 *     every holding's triggers, stats and base rates are measured.
 *  2. Rules turn what needs no judgement into alerts: falls of core funds in
 *     context, satellites past their cap, stale prices, a split the feed
 *     missed, drift from the plan and dividends to record.
 *  3. Holdings with exit signals go to the model in batches of up to ten:
 *     hold, consider_close or close, with reasons, cited stats and
 *     headlines. A hold is journaled and stands until the signals escalate
 *     (a new trigger, or mild to severe) or a week passes.
 *  4. Without a model (no consent, quota, offline), severe signals still
 *     raise a rules alert with the real stats, base rates and headlines.
 *  5. Alerts are written in one batch: new ones, escalations, and the
 *     resolution of those whose condition cleared.
 */

const DAY_MS = 86_400_000;
/** A model's hold stands this long unless the signals escalate. */
export const HOLD_STANDS_MS = 7 * DAY_MS;
const BATCH_SIZE = 10;
const HEADLINES_PER_HOLDING = 5;
const SEED = 7_919;
const TEMPERATURE = 0.1;
const MAX_OUTPUT_TOKENS = 2_000;
const MAX_STORED_PROMPT_CHARS = 20_000;
const MAX_STORED_ANSWER_CHARS = 8_000;
/** Shown on rules alerts, and on model alerts that cited none. */
const DEFAULT_STATS: readonly StatKey[] = ["ret1m", "ret1y", "vol1y", "dd52w", "sma200gap"];
/** Drift this far from target (bps) is a warning, not just information. */
const DRIFT_WARNING_BPS = 1_000;

export type ReviewTrigger = "schedule" | "manual" | "severe_trigger";

/** Why holdings with exit signals didn't get a model review. */
export type ReviewStop =
  | "llm_off"
  | "cloudConsentRequired"
  | "rateLimited"
  | "llm_unavailable"
  | "prompt_too_long"
  | "invalid_answer";

export interface ReviewOptions {
  userId: number;
  trigger: ReviewTrigger;
  now?: number;
  /** Defaults to the user's auto-review setting (always on for a manual check). */
  useLlm?: boolean;
}

/** Seams for tests; production uses the defaults. */
export interface ReviewDeps {
  provider?: MarketDataProvider | null;
  resolveModel?: (userId: number) => Promise<LlmHandle>;
  /** The model the user may use now; asked again before a repair call. */
  allowedModel?: (userId: number) => Promise<ProviderInfo>;
  modelDigest?: (info: ProviderInfo) => Promise<string | null>;
}

export interface ReviewResult {
  /** Holdings with exit signals. */
  candidates: number;
  /** Of them, decided by the model in this run. */
  reviewed: number;
  /** "used", "not_needed", or why the model wasn't (fully) used. */
  llm: "used" | "not_needed" | ReviewStop;
  raised: number;
  resolved: number;
}

// ---------------------------------------------------------------------------
// What the model reviewed before
// ---------------------------------------------------------------------------

interface PastReview {
  codes: Set<string>;
  at: number;
}

/** The latest model review per security: a hold, or the exit alert it raised. */
async function pastReviews(userId: number): Promise<Map<number, PastReview>> {
  const out = new Map<number, PastReview>();
  const note = (securityId: number | null, codes: readonly string[], at: number) => {
    if (securityId === null) return;
    const prev = out.get(securityId);
    if (!prev || prev.at < at) out.set(securityId, { codes: new Set(codes), at });
  };
  const holds = await db
    .select({
      securityId: investJournal.securityId,
      payloadJson: investJournal.payloadJson,
      createdAt: investJournal.createdAt,
    })
    .from(investJournal)
    .where(and(eq(investJournal.userId, userId), eq(investJournal.type, "review_hold")))
    .orderBy(desc(investJournal.createdAt))
    .limit(200);
  for (const h of holds) {
    let codes: string[] = [];
    try {
      const payload = JSON.parse(h.payloadJson) as { codes?: unknown };
      if (Array.isArray(payload.codes)) codes = payload.codes.map(String);
    } catch {
      // A malformed payload counts as a review of nothing in particular.
    }
    note(h.securityId, codes, h.createdAt?.getTime() ?? 0);
  }
  const alerts = await db
    .select({
      securityId: investAlerts.securityId,
      triggersJson: investAlerts.triggersJson,
      updatedAt: investAlerts.updatedAt,
    })
    .from(investAlerts)
    .where(
      and(
        eq(investAlerts.userId, userId),
        eq(investAlerts.kind, "exit"),
        eq(investAlerts.origin, "ai"),
        or(eq(investAlerts.status, "open"), eq(investAlerts.status, "dismissed")),
      ),
    );
  for (const a of alerts) {
    let codes: string[] = [];
    try {
      const facts = JSON.parse(a.triggersJson) as { code?: unknown }[];
      codes = facts.map((f) => String(f.code));
    } catch {
      // As above.
    }
    note(a.securityId, codes, a.updatedAt?.getTime() ?? 0);
  }
  return out;
}

function severityOfCodes(codes: ReadonlySet<string>): Severity {
  const triggers = [...codes].map(
    (code): Trigger => ({ code: code as ExitTrigger, value: 0, threshold: 0, since: null }),
  );
  return severityOf(triggers);
}

/** A model review is due when there was none, the signals escalated, or a week passed. */
export function reviewDue(exit: readonly Trigger[], past: PastReview | undefined, now: number) {
  if (exit.length === 0) return false;
  if (!past || now - past.at >= HOLD_STANDS_MS) return true;
  if (exit.some((t) => !past.codes.has(t.code))) return true;
  return severityOf(exit) === "severe" && severityOfCodes(past.codes) !== "severe";
}

// ---------------------------------------------------------------------------
// Rules alerts
// ---------------------------------------------------------------------------

function pickStats(stats: readonly StatValue[], keys: readonly StatKey[]): StatValue[] {
  return keys.flatMap((k) => stats.filter((s) => s.key === k));
}

function headlineSources(headlines: readonly Headline[]): ResolvedSource[] {
  return headlines.map((h, i) => ({
    id: `N${i + 1}`,
    title: h.title,
    url: h.url,
    publisher: h.publisher,
    publishedAt: h.publishedAt,
  }));
}

function draftBase(h: HeldSignal) {
  return {
    securityId: h.holding.securityId,
    sleeve: h.sleeve,
    analysisId: null,
    sources: null,
    rationale: null,
    counterpoint: null,
  };
}

/** Alerts that need no judgement: context, caps, data, drift and dividends. */
export function rulesDrafts(snap: ReviewSnapshot): AlertDraft[] {
  const drafts: AlertDraft[] = [];
  for (const h of snap.held) {
    const e = h.evaluation;
    const sec = h.holding.securityId;
    for (const t of e.data) {
      drafts.push({
        ...draftBase(h),
        dedupeKey: t.code === "split_suspect" ? `split:${sec}` : `stale:${sec}`,
        origin: "rules",
        kind: "data_stale",
        action: "info",
        severity: t.code === "split_suspect" ? "warning" : "info",
        facts: [t],
        stats: null,
        baseRates: null,
      });
    }
    if (e.context.length > 0) {
      const codes = new Set(e.context.map((t) => t.code));
      drafts.push({
        ...draftBase(h),
        dedupeKey: `context:${sec}`,
        origin: "rules",
        kind: "context",
        action: "hold",
        severity: "info",
        facts: e.context,
        stats: pickStats(h.stats, DEFAULT_STATS),
        baseRates: h.baseRates.filter((b) => codes.has(b.trigger)),
      });
    }
    for (const t of e.info) {
      drafts.push({
        ...draftBase(h),
        dedupeKey: `take_profit:${sec}`,
        origin: "rules",
        kind: "take_profit",
        action: "rebalance",
        severity: "info",
        facts: [t],
        stats: pickStats(h.stats, ["ret1y", "vol1y"]),
        baseRates: null,
      });
    }
  }

  const drift = snap.plan ? driftFrom(snap.plan, snap.bySleeve) : null;
  if (drift && drift.off.length > 0) {
    const off = new Set(drift.off.map((l) => l.group));
    const worst = Math.max(...drift.off.map((l) => Math.abs(l.currentBps - l.targetBps)));
    drafts.push({
      dedupeKey: `drift:${snap.tier}`,
      securityId: null,
      sleeve: null,
      analysisId: null,
      origin: "rules",
      kind: "rebalance",
      action: "rebalance",
      severity: worst >= DRIFT_WARNING_BPS ? "warning" : "info",
      facts: drift.lines.map((l) => ({
        code: "drift" as const,
        group: l.group,
        currentBps: l.currentBps,
        targetBps: l.targetBps,
        off: off.has(l.group),
      })),
      stats: null,
      baseRates: null,
      sources: null,
      rationale: null,
      counterpoint: null,
    });
  }

  // A market event: check the groups against their bands and say where new
  // money goes. One alert per tier while the event lasts; never a new pick.
  // It is context, so it stays out of the bell: a broken band is already the
  // drift alert's warning, and the same situation shouldn't ring twice.
  const reasons = marketReasons(snap.market);
  const lines = snap.plan ? (driftFrom(snap.plan, snap.bySleeve)?.lines ?? null) : null;
  if (reasons.length > 0 && lines && drift) {
    const off = new Set(drift.off.map((l) => l.group));
    drafts.push({
      dedupeKey: `market:${snap.tier}`,
      securityId: null,
      sleeve: null,
      analysisId: null,
      origin: "rules",
      kind: "rebalance",
      action: off.size > 0 ? "rebalance" : "info",
      severity: "info",
      facts: [
        { code: "market_event", reasons, ...snap.market },
        ...lines.map((l) => ({
          code: "drift" as const,
          group: l.group,
          currentBps: l.currentBps,
          targetBps: l.targetBps,
          off: off.has(l.group),
        })),
        { code: "new_money", groups: newMoneyGroups(lines) },
      ],
      stats: null,
      baseRates: null,
      sources: null,
      rationale: null,
      counterpoint: null,
    });
  }

  for (const d of snap.dividends) {
    const held = snap.held.find((h) => h.holding.securityId === d.securityId);
    drafts.push({
      dedupeKey: `dividend:${d.listingId}:${d.exDate}`,
      securityId: d.securityId,
      sleeve: held?.sleeve ?? null,
      analysisId: null,
      origin: "rules",
      kind: "dividend",
      action: "record_dividend",
      severity: "info",
      facts: [
        {
          code: "dividend",
          listingId: d.listingId,
          exDate: d.exDate,
          amountPerUnit: d.amountPerUnit,
          currency: d.currency,
          unitsE8: d.unitsE8,
          grossCents: d.grossCents,
        },
      ],
      stats: null,
      baseRates: null,
      sources: null,
      rationale: null,
      counterpoint: null,
    });
  }
  return drafts;
}

/** A severe exit signal with no model to judge it: the facts, without prose. */
function rulesExitDraft(h: HeldSignal): AlertDraft {
  const risky = h.evaluation.exit.some((t) => t.code === "news_risk")
    ? h.headlines.filter((n) => isRiskHeadline(n.title)).slice(0, HEADLINES_PER_HOLDING)
    : [];
  return {
    ...draftBase(h),
    dedupeKey: `exit:${h.holding.securityId}`,
    origin: "rules",
    kind: "exit",
    action: "consider_close",
    severity: "warning",
    facts: h.evaluation.exit,
    stats: pickStats(h.stats, DEFAULT_STATS),
    baseRates: h.baseRates.filter((b) => h.evaluation.exit.some((t) => t.code === b.trigger)),
    sources: risky.length > 0 ? headlineSources(risky) : null,
  };
}

function aiExitDraft(h: HeldSignal, d: ReviewDecision, analysisId: number | null): AlertDraft {
  const severity: AlertSeverity = d.action === "close" ? "critical" : "warning";
  return {
    dedupeKey: `exit:${h.holding.securityId}`,
    securityId: h.holding.securityId,
    sleeve: h.sleeve,
    analysisId,
    origin: "ai",
    kind: "exit",
    action: d.action,
    severity,
    facts: h.evaluation.exit,
    stats: d.stats.length > 0 ? d.stats : pickStats(h.stats, DEFAULT_STATS),
    baseRates: h.baseRates.filter((b) => h.evaluation.exit.some((t) => t.code === b.trigger)),
    sources: d.sources.length > 0 ? d.sources : null,
    rationale: d.reason,
    counterpoint: d.counterpoint,
  };
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

interface BatchOutcome {
  decisions: ReviewDecision[];
  prompt: string | null;
  answers: unknown[];
  repairs: number;
  issues: ReviewIssue[];
  error: "prompt_too_long" | "invalid_answer" | LlmRefusalCode | null;
}

function promptHoldings(batch: readonly HeldSignal[], now: number): ReviewHolding[] {
  return batch.map((h) => ({
    symbol: h.holding.symbol,
    name: h.holding.name,
    vehicle: h.holding.vehicle,
    sleeve: h.sleeve,
    heldDays: Math.max(0, Math.floor((now - h.holding.firstBoughtAt) / DAY_MS)),
    unrealizedPct: h.holding.unrealizedPct,
    weightBps: h.signals.weightBps,
    capBps: h.signals.capBps,
    triggers: h.evaluation.exit,
    stats: h.stats,
    baseRates: h.baseRates.filter((b) => h.evaluation.exit.some((t) => t.code === b.trigger)),
  }));
}

/** One batch: a call plus one repair for the holdings the first answer missed. */
async function reviewBatch(
  llm: LlmHandle,
  snap: ReviewSnapshot,
  batch: readonly HeldSignal[],
  withHeadlines: boolean,
): Promise<BatchOutcome> {
  const resolved = new Map<string, ResolvedSource>();
  const promptHeadlines: Parameters<typeof buildReviewPrompt>[0]["headlines"] = [];
  const targets: ReviewTarget[] = batch.map((h) => {
    const ids = new Set<string>();
    if (withHeadlines) {
      for (const n of h.headlines.slice(0, HEADLINES_PER_HOLDING)) {
        const id = `N${resolved.size + 1}`;
        resolved.set(id, {
          id,
          title: n.title,
          url: n.url,
          publisher: n.publisher,
          publishedAt: n.publishedAt,
        });
        promptHeadlines.push({
          id,
          symbol: h.holding.symbol,
          title: n.title,
          publisher: n.publisher,
          ageDays: (snap.now - n.publishedAt) / DAY_MS,
        });
        ids.add(id);
      }
    }
    return {
      securityId: h.holding.securityId,
      symbol: h.holding.symbol,
      stats: h.stats,
      headlineIds: ids,
    };
  });
  const built = buildReviewPrompt({
    tier: snap.tier,
    language: snap.language,
    holdings: promptHoldings(batch, snap.now),
    headlines: promptHeadlines,
  });
  const decided = new Map<number, ReviewDecision>();
  const answers: unknown[] = [];
  let issues: ReviewIssue[] = [];
  let prompt = built.prompt;
  // A refused repair (consent revoked or model changed since the first send)
  // stops the batch but keeps what was already decided.
  let stop: LlmRefusalCode | null = null;
  for (let round = 0; round < 2; round++) {
    const sent = await sendRound(llm, built, prompt, round);
    if ("stop" in sent) {
      stop = sent.stop;
      break;
    }
    if ("badText" in sent) {
      answers.push(sent.badText);
      issues = [
        { code: "missing_holding", detail: "The answer was not JSON matching the schema." },
      ];
    } else {
      answers.push(sent.answer);
      const missing = targets.filter((t) => !decided.has(t.securityId));
      const result = validateReview(sent.answer, missing, resolved);
      for (const d of result.decisions) decided.set(d.securityId, d);
      issues = result.issues;
    }
    if (decided.size === targets.length) break;
    prompt = repairPrompt(built.prompt, answers[answers.length - 1] ?? null, issues);
  }
  return {
    decisions: [...decided.values()],
    prompt: built.prompt,
    answers,
    repairs: Math.max(0, answers.length - 1),
    issues: decided.size === targets.length ? [] : issues,
    error: decided.size === targets.length ? null : (stop ?? "invalid_answer"),
  };
}

/**
 * One send of a batch: the answer, the text of one that didn't parse, or why
 * the batch ends here. The first send's failures go up to the caller; on a
 * repair, a prompt that no longer fits ends it (`stop: null`) and a refusal
 * ends it with its code.
 */
async function sendRound(
  llm: LlmHandle,
  built: { instructions: string; prompt: string },
  prompt: string,
  round: number,
): Promise<{ answer: ReviewAnswer } | { badText: unknown } | { stop: LlmRefusalCode | null }> {
  try {
    const answer = await llm.generateStructured({
      instructions: built.instructions,
      prompt,
      schema: ReviewAnswer,
      temperature: TEMPERATURE,
      seed: SEED,
      numCtx: env().INVEST_LLM_NUM_CTX,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      maxRetries: 1,
    });
    return { answer };
  } catch (err) {
    if (err instanceof LlmBadAnswer) return { badText: err.text };
    if (round === 0) throw err;
    if (err instanceof LlmPromptTooLong) return { stop: null };
    const refusal = llmRefusalCode(err);
    if (refusal) return { stop: refusal };
    throw err;
  }
}

/** A batch, retried once without headlines when the prompt doesn't fit. */
async function reviewBatchFitting(
  llm: LlmHandle,
  snap: ReviewSnapshot,
  batch: readonly HeldSignal[],
): Promise<BatchOutcome> {
  try {
    return await reviewBatch(llm, snap, batch, true);
  } catch (err) {
    if (!(err instanceof LlmPromptTooLong)) throw err;
  }
  try {
    return await reviewBatch(llm, snap, batch, false);
  } catch (err) {
    if (!(err instanceof LlmPromptTooLong)) throw err;
    return {
      decisions: [],
      prompt: null,
      answers: [],
      repairs: 0,
      issues: [],
      error: "prompt_too_long",
    };
  }
}

interface ModelRun {
  decisions: Map<number, ReviewDecision>;
  outcomes: BatchOutcome[];
  stop: ReviewStop | null;
  info: ProviderInfo | null;
}

function llmRefusal(error: BatchOutcome["error"]): boolean {
  return error === "cloudConsentRequired" || error === "rateLimited";
}

async function askModel(
  snap: ReviewSnapshot,
  due: readonly HeldSignal[],
  resolveModel: (userId: number) => Promise<LlmHandle>,
  allowedModel: (userId: number) => Promise<ProviderInfo> = allowedModelForUser,
): Promise<ModelRun> {
  const run: ModelRun = { decisions: new Map(), outcomes: [], stop: null, info: null };
  for (let i = 0; i < due.length; i += BATCH_SIZE) {
    const batch = due.slice(i, i + BATCH_SIZE);
    try {
      const llm = recheckEachSend(await resolveModel(snap.userId), snap.userId, allowedModel);
      run.info ??= llm.info;
      const outcome = await reviewBatchFitting(llm, snap, batch);
      run.outcomes.push(outcome);
      for (const d of outcome.decisions) run.decisions.set(d.securityId, d);
      if (outcome.error) run.stop ??= outcome.error;
      // Refused mid-batch (revoked, or another model chosen): the run ends
      // here with what it decided, rather than going on with a new handle.
      if (llmRefusal(outcome.error)) {
        // The refusal that ended the run is what it reports, over an earlier
        // batch's error: the UI then shows how to allow the model again.
        run.stop = outcome.error;
        break;
      }
    } catch (err) {
      const refusal = llmRefusalCode(err);
      if (!refusal) {
        console.warn(
          "[investments] the review model failed; severe signals get rules alerts:",
          redact(err instanceof Error ? err.message : String(err)),
        );
      }
      run.stop = refusal ?? "llm_unavailable";
      break;
    }
  }
  return run;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** A split the feed hasn't recorded: fetch the listing's history and actions again. */
async function refetchSuspects(snap: ReviewSnapshot, provider: MarketDataProvider, now: number) {
  const ids = snap.held
    .filter((h) => h.evaluation.data.some((t) => t.code === "split_suspect"))
    .map((h) => h.holding.listingId);
  if (ids.length === 0) return false;
  const listings = await db.select().from(investListings).where(inArray(investListings.id, ids));
  let refetched = false;
  for (const listing of listings) {
    try {
      // Corrected bars can be stored before the budget refuses the splits: they count too.
      await refreshListing(listing, provider, {
        now,
        force: true,
        onStored: () => {
          refetched = true;
        },
      });
    } catch (err) {
      issueFor(listing.symbol, err);
      if (isFatal(err)) break;
    }
  }
  return refetched;
}

function exitKey(securityId: number): string {
  return `exit:${securityId}`;
}

async function openReviewRow(userId: number, trigger: ReviewTrigger, now: number): Promise<number> {
  const [row] = await db
    .insert(investAnalyses)
    .values({ userId, kind: "review", trigger, status: "running", startedAt: new Date(now) })
    .returning({ id: investAnalyses.id });
  if (!row) throw new Error("insert failed");
  return row.id;
}

async function closeReviewRow(
  analysisId: number,
  model: ModelRun,
  due: readonly HeldSignal[],
  digest: string | null,
  now: number,
): Promise<void> {
  const prompts = model.outcomes.flatMap((o) => (o.prompt ? [o.prompt] : []));
  const used = model.decisions.size > 0;
  const inputsJson = JSON.stringify({
    v: 1,
    holdings: due.map((h) => ({
      symbol: h.holding.symbol,
      codes: h.evaluation.exit.map((t) => t.code),
    })),
    prompts: prompts.map((p) => capText(p, MAX_STORED_PROMPT_CHARS)),
  });
  await db
    .update(investAnalyses)
    .set({
      status: used ? "ok" : "skipped",
      skipReason: used ? null : model.stop,
      provider: model.info?.provider ?? null,
      model: model.info?.model ?? null,
      modelDigest: digest,
      promptHash: prompts.length > 0 ? sha256(prompts.join("\n\u0000\n")) : null,
      inputsHash: sha256(inputsJson),
      inputsJson,
      outputJson: JSON.stringify(
        model.outcomes.map((o) =>
          o.answers.map((a) =>
            capText(typeof a === "string" ? a : JSON.stringify(a ?? null), MAX_STORED_ANSWER_CHARS),
          ),
        ),
      ),
      validationJson: JSON.stringify(
        model.outcomes.map((o) => ({ error: o.error, repairs: o.repairs, issues: o.issues })),
      ),
      repairs: model.outcomes.reduce((n, o) => n + o.repairs, 0),
      finishedAt: new Date(Math.max(now, Date.now())),
    })
    .where(eq(investAnalyses.id, analysisId));
}

/** The kinds a review evaluates: all of them, so a cleared condition always resolves. */
const REVIEWED_KINDS: ReadonlySet<AlertKind> = new Set(ALERT_KINDS);

async function execute(opts: ReviewOptions, deps: ReviewDeps, now: number): Promise<ReviewResult> {
  const { userId } = opts;
  const base = deps.provider === undefined ? marketData() : deps.provider;
  // The VIX and re-fetched listings count against the day's budget too.
  const { provider, budget } = base ? await budgeted(base, now) : { provider: null, budget: null };
  // Skipped step by step while fresh; failures are logged there and leave the cache as it is.
  if (provider) {
    await refreshForUser(userId, { provider, now });
    await refreshVix(provider, now, budget?.smallPlan ?? false);
  }
  let snap = await loadReviewSnapshot(userId, { now, manual: provider === null });
  if (provider && (await refetchSuspects(snap, provider, now))) {
    snap = await loadReviewSnapshot(userId, { now, manual: false });
  }

  const drafts = rulesDrafts(snap);
  const keep = new Set<string>();
  const resolve = new Set<string>();
  const journal: JournalDraft[] = [];
  const candidates = snap.held.filter((h) => h.evaluation.exit.length > 0);
  const past = await pastReviews(userId);
  const due = candidates.filter((h) =>
    reviewDue(h.evaluation.exit, past.get(h.holding.securityId), now),
  );
  for (const h of candidates) if (!due.includes(h)) keep.add(exitKey(h.holding.securityId));

  const useLlm = opts.useLlm ?? (opts.trigger === "manual" ? true : snap.autoReview);
  let model: ModelRun = { decisions: new Map(), outcomes: [], stop: null, info: null };
  let analysisId: number | null = null;
  if (due.length > 0 && !useLlm) model.stop = "llm_off";
  if (due.length > 0 && useLlm) {
    analysisId = await openReviewRow(userId, opts.trigger, now);
    model = await askModel(
      snap,
      due,
      deps.resolveModel ?? ((id) => resolveModelForUser(id, "invest-review")),
      deps.allowedModel,
    );
    const digest = model.info
      ? await (deps.modelDigest ?? ((info) => ollamaDigest(info)))(model.info)
      : null;
    await closeReviewRow(analysisId, model, due, digest, now);
  }

  const aiAlerts = new Set(
    (
      await db
        .select({ securityId: investAlerts.securityId })
        .from(investAlerts)
        .where(
          and(
            eq(investAlerts.userId, userId),
            eq(investAlerts.kind, "exit"),
            eq(investAlerts.origin, "ai"),
            or(eq(investAlerts.status, "open"), eq(investAlerts.status, "dismissed")),
          ),
        )
    ).map((r) => r.securityId),
  );
  for (const h of due) {
    const sec = h.holding.securityId;
    const decision = model.decisions.get(sec);
    if (decision?.action === "hold") {
      resolve.add(exitKey(sec));
      journal.push({
        type: "review_hold",
        securityId: sec,
        analysisId,
        payload: {
          codes: h.evaluation.exit.map((t) => t.code),
          severity: h.evaluation.severity,
          reason: decision.reason,
        },
      });
    } else if (decision) {
      drafts.push(aiExitDraft(h, decision, analysisId));
    } else if (aiAlerts.has(sec)) {
      // Keep the model's last word rather than replace it with rules.
      keep.add(exitKey(sec));
    } else if (h.evaluation.severity === "severe") {
      drafts.push(rulesExitDraft(h));
    } else {
      keep.add(exitKey(sec));
    }
  }

  const reasons = marketReasons(snap.market);
  if (
    reasons.length > 0 &&
    drafts.some((d) => d.dedupeKey.startsWith("market:")) &&
    (snap.lastMarketEventAt === null || now - snap.lastMarketEventAt >= MARKET_EVENT_EVERY_MS)
  ) {
    journal.push({
      type: "market_event",
      securityId: null,
      analysisId: null,
      payload: { reasons, tier: snap.tier, ...snap.market },
    });
  }

  const synced = await syncAlerts(
    userId,
    { drafts, keep, resolve, kinds: REVIEWED_KINDS, journal },
    new Date(now),
  );
  return {
    candidates: candidates.length,
    reviewed: model.decisions.size,
    llm: due.length === 0 ? "not_needed" : (model.stop ?? "used"),
    raised: synced.raised,
    resolved: synced.resolved,
  };
}

/**
 * Keeps the VIX close current for the market-event check (skipped while
 * fresh). `lean` on a small plan, as in the universe refresh: the day's calls
 * are for the holdings first.
 */
async function refreshVix(provider: MarketDataProvider, now: number, lean: boolean): Promise<void> {
  const [vix] = await db.select().from(investListings).where(eq(investListings.symbol, VIX_SYMBOL));
  if (!vix || vix.status === "invalid") return;
  try {
    await refreshListing(vix, provider, {
      now,
      lean,
      actionsMaxAgeMs: lean ? LEAN_ACTIONS_MAX_AGE_MS : undefined,
    });
  } catch (err) {
    console.warn(
      "[investments] VIX refresh failed:",
      redact(err instanceof Error ? err.message : String(err)),
    );
  }
}

const running = new Map<number, Promise<ReviewResult>>();

/** Whether a review is running in this process for the user (for the status poll). */
export function reviewRunning(userId: number): boolean {
  return running.has(userId);
}

/**
 * Runs a review. Concurrent calls for one user share one run (the scheduler
 * also holds a lease per user, across processes). Throws on failure; the
 * scheduler records it and backs off.
 */
export function runReview(opts: ReviewOptions, deps: ReviewDeps = {}): Promise<ReviewResult> {
  const pending = running.get(opts.userId);
  if (pending) return pending;
  const run = execute(opts, deps, opts.now ?? Date.now()).finally(() => {
    running.delete(opts.userId);
  });
  running.set(opts.userId, run);
  return run;
}

/**
 * Whether a severe exit signal is waiting for a review: the cheap check the
 * scheduler runs after each price refresh to review at once rather than at
 * the next six-hourly slot. Reads the local database only.
 */
export async function severeReviewPending(
  userId: number,
  now: number = Date.now(),
): Promise<boolean> {
  const snap = await loadReviewSnapshot(userId, { now, manual: marketData() === null });
  const severe = snap.held.filter((h) => h.evaluation.severity === "severe");
  if (severe.length === 0) return false;
  const past = await pastReviews(userId);
  // A rules alert covers its holding until the model can look: the regular
  // review retries the model, so an unreachable model isn't retried every
  // few minutes.
  const ruled = new Set(
    (
      await db
        .select({ securityId: investAlerts.securityId })
        .from(investAlerts)
        .where(
          and(
            eq(investAlerts.userId, userId),
            eq(investAlerts.kind, "exit"),
            eq(investAlerts.origin, "rules"),
            or(eq(investAlerts.status, "open"), eq(investAlerts.status, "dismissed")),
          ),
        )
    ).map((r) => r.securityId),
  );
  return severe.some(
    (h) =>
      !ruled.has(h.holding.securityId) &&
      reviewDue(h.evaluation.exit, past.get(h.holding.securityId), now),
  );
}

export type { AlertFact };
