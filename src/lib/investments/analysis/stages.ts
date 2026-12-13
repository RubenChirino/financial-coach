import "server-only";

import type { z } from "zod";
import { LlmBadAnswer, type LlmHandle, LlmPromptTooLong, type LlmPurpose } from "@/lib/llm/gateway";
import type { ProviderInfo } from "@/lib/llm/provider";
import { costUsd, type LlmUsage } from "@/lib/llm/usage";
import { cleanText } from "../text";
import {
  addClaims,
  type Checked,
  type Claim,
  checkExplanation,
  claimKey,
  type Explanation,
  figuresGrounded,
  filterClaims,
  isEmpty,
  listClaims,
  mergeRepair,
  type PlacedClaim,
} from "./claims";
import {
  comparable,
  type Evidence,
  type Registry,
  registryOf,
  resolveCites,
  shownEvidence,
  withoutInlineIds,
} from "./evidence";
import {
  type Consensus,
  clamp,
  consensus,
  MAX_VIEW,
  median,
  type Opinion,
  SAMPLES,
} from "./opinions";
import { type BuiltPrompt, repairPrompt } from "./prompt";
import { BriefAnswer, CriticAnswer, ExplainAnswer, ResearchAnswer } from "./schema";
import {
  type BriefInput,
  briefPrompt,
  criticPrompt,
  type ExplainInput,
  type ExposureRow,
  explainPrompt,
  REGIMES,
  type Regime,
  type ResearchItem,
  researchPrompt,
} from "./stage-prompts";
import type { Issue, TierPlan, ValidationNote } from "./validate";

/**
 * The model's side of an analysis, stage by stage. Nothing here decides a
 * weight or touches the database.
 *
 *  1. `runBrief`: the market, once per run, as the middle of three answers.
 *  2. `runResearch`: satellites and tilts in batches, each also three times.
 *  3. `explain`: the words for a tier's plan, with one repair when code finds
 *     something wrong.
 *  4. `critique`: an independent call checks those claims; what it rejects is
 *     rewritten once, checked again, and dropped if it still fails.
 *
 * An unusable answer is a missing sample or a dropped claim. A refusal or an
 * outage throws: the caller stops using the model for the rest of the run.
 */

export const STAGES = ["brief", "research", "explain", "critic"] as const;
export type Stage = (typeof STAGES)[number];

const SEED = 7_919;
const LOCAL_TEMPERATURE = 0.1;
const MAX_OUTPUT: Readonly<Record<Stage, number>> = {
  brief: 4_000,
  research: 4_000,
  explain: 4_000,
  critic: 3_000,
};
export const BATCH_SIZE = 8;
export const MAX_BATCHES = 5;
/**
 * Once a run has cost this much, the questions still to ask are asked once
 * instead of three times, so a run on a dear model stays around $3.
 */
const ENSEMBLE_BUDGET_USD = 1.75;
/**
 * How long a cloud model gets for one answer, retries included. A call that
 * stalls counts as a failed one, so it can't hold back the plan. A local
 * model is as fast as the machine it runs on: only the run's deadline stops it.
 */
const CLOUD_DEADLINE_MS = 5 * 60_000;
const MAX_TEXT = 400;
const MAX_DRIVERS = 5;
const MAX_REPAIR_ECHO = 12_000;
const FEW_HEADLINES = 6;

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

export interface StageUsage extends LlmUsage {
  calls: number;
}

export interface RunUsage extends StageUsage {
  /** Null when the model's price isn't known; 0 on a local model. */
  costUsd: number | null;
  stages: Partial<Record<Stage, StageUsage>>;
}

export interface Meter {
  record(stage: Stage, info: ProviderInfo): (usage: LlmUsage) => void;
  total(): RunUsage;
}

export function usageMeter(): Meter {
  const stages: Partial<Record<Stage, StageUsage>> = {};
  let cost: number | null = 0;
  return {
    record: (stage, info) => (usage) => {
      const own = stages[stage] ?? { calls: 0, inputTokens: 0, outputTokens: 0 };
      stages[stage] = {
        calls: own.calls + 1,
        inputTokens: own.inputTokens + usage.inputTokens,
        outputTokens: own.outputTokens + usage.outputTokens,
      };
      const usd = costUsd(info, usage);
      cost = cost === null || usd === null ? null : cost + usd;
    },
    total: () => {
      const all = Object.values(stages);
      const sum = (f: (s: StageUsage) => number) => all.reduce((s, x) => s + f(x), 0);
      return {
        calls: sum((s) => s.calls),
        inputTokens: sum((s) => s.inputTokens),
        outputTokens: sum((s) => s.outputTokens),
        costUsd: cost,
        stages,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

export interface StageContext {
  /** The model the run started with. Every handle `resolve` gives is of this one. */
  model: ProviderInfo;
  resolve(purpose: LlmPurpose): Promise<LlmHandle>;
  /**
   * Asked before every call, since a handle outlives the user's choice: throws
   * when they picked another model or took back their consent, or when the run
   * has no time left for the model.
   */
  confirm(): Promise<void>;
  /** Cuts short the call under way when the run has no time left for the model. */
  deadline: AbortSignal;
  meter: Meter;
  /** Context window to ask a local model for. */
  numCtx: number;
}

/** The run has to save its plan now: what the model hasn't said by then is left out. */
export class OutOfTime extends Error {
  constructor() {
    super("the run has no time left for the model");
    this.name = "OutOfTime";
  }
}

async function ask<T>(
  ctx: StageContext,
  llm: LlmHandle,
  stage: Stage,
  built: BuiltPrompt,
  schema: z.ZodType<T>,
  sample = 0,
): Promise<T> {
  await ctx.confirm();
  try {
    return await llm.generateStructured({
      instructions: built.instructions,
      prompt: built.prompt,
      schema,
      seed: SEED + sample,
      numCtx: ctx.numCtx,
      maxOutputTokens: MAX_OUTPUT[stage],
      maxRetries: 2,
      // Cloud models keep their own setting: some take none, and samples should differ.
      ...(llm.info.isLocal
        ? { temperature: LOCAL_TEMPERATURE, abortSignal: ctx.deadline }
        : { abortSignal: AbortSignal.any([ctx.deadline, AbortSignal.timeout(CLOUD_DEADLINE_MS)]) }),
      onUsage: ctx.meter.record(stage, llm.info),
    });
  } catch (err) {
    if (ctx.deadline.aborted) throw new OutOfTime();
    throw err;
  }
}

/** The same question several times, at once. Unusable answers are left out; an outage throws. */
async function ensemble<T>(
  ctx: StageContext,
  llm: LlmHandle,
  stage: Stage,
  built: BuiltPrompt,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const spent = ctx.meter.total().costUsd ?? 0;
  const samples = spent < ENSEMBLE_BUDGET_USD ? SAMPLES : 1;
  const settled = await Promise.allSettled(
    Array.from({ length: samples }, (_, i) => ask(ctx, llm, stage, built, schema, i)),
  );
  const answers = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
  if (answers.length > 0) return answers;
  for (const s of settled) {
    if (s.status === "rejected" && !(s.reason instanceof LlmBadAnswer)) throw s.reason;
  }
  return [];
}

const tidy = (text: string) => cleanText(withoutInlineIds(text), MAX_TEXT);

interface RawOpinion {
  view: number;
  confidence: number;
  text: string;
  risks: string;
  cites: readonly string[];
}

/** A usable opinion rests on at least one real fact; null otherwise. */
function opinionOf(raw: RawOpinion, registry: Registry): Opinion | null {
  if (!Number.isFinite(raw.view) || !Number.isFinite(raw.confidence)) return null;
  const { found } = resolveCites(raw.cites, registry);
  if (found.length === 0) return null;
  return {
    view: clamp(raw.view, -MAX_VIEW, MAX_VIEW),
    confidence: clamp(raw.confidence, 0, 1),
    text: tidy(raw.text),
    risks: tidy(raw.risks),
    cites: found.map((e) => e.id),
  };
}

/** One opinion per key: the first a sample gives counts, so repeating a row adds nothing. */
function agree(
  samples: readonly (readonly (RawOpinion & { key: string })[])[],
  /** The evidence each key may rest on. */
  evidence: ReadonlyMap<string, Registry>,
): Map<string, Consensus> {
  const byKey = new Map<string, Opinion[]>();
  for (const rows of samples) {
    const seen = new Set<string>();
    for (const row of rows) {
      const registry = evidence.get(row.key);
      if (!registry || seen.has(row.key)) continue;
      const opinion = opinionOf(row, registry);
      if (!opinion) continue;
      seen.add(row.key);
      byKey.set(row.key, [...(byKey.get(row.key) ?? []), opinion]);
    }
  }
  const out = new Map<string, Consensus>();
  for (const [key, opinions] of byKey) {
    const c = consensus(opinions);
    if (c) out.set(key, c);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stage 1: the brief
// ---------------------------------------------------------------------------

export interface MarketBrief {
  regime: Regime;
  drivers: { text: string; cites: string[] }[];
  /** By exposure key. */
  exposures: Map<string, Consensus>;
  samples: number;
}

export async function runBrief(
  ctx: StageContext,
  llm: LlmHandle,
  asked: BriefInput,
  registry: Registry,
): Promise<MarketBrief | null> {
  // A view compares: without facts on both sides there is nothing to ask, whatever a model would say.
  const input = {
    ...asked,
    exposures: asked.exposures.filter((e) => comparable(e.facts, e.versus.facts)),
  };
  const { market, assumptions, headlines } = input;
  const answers = await ensemble(ctx, llm, "brief", briefPrompt(input), BriefAnswer);
  const ranks = answers.flatMap((a) => {
    const i = (REGIMES as readonly string[]).indexOf(a.regime.trim().toLowerCase());
    return i < 0 ? [] : [i];
  });
  if (ranks.length === 0) return null;
  const regime = REGIMES[Math.ceil(median(ranks))] as Regime;
  const shared = shownEvidence(registry, headlines, market, assumptions);
  const factsOf = (e: ExposureRow) => registryOf(e.facts, e.versus.facts);
  const shown = new Map([...shared, ...input.exposures.flatMap((e) => [...factsOf(e)])]);
  // The statements come whole from one answer that read the market as the middle one did.
  // Without such an answer there are none: another reading's reasons don't explain this one.
  const speaker = answers.find((a) => a.regime.trim().toLowerCase() === regime);
  const drivers = (speaker?.drivers ?? []).flatMap((d) => {
    const { found } = resolveCites(d.cites, shown);
    const text = tidy(d.text);
    // No second model checks these, and the page shows them: a figure its facts don't have drops one.
    if (found.length === 0 || !text || !figuresGrounded(text, found)) return [];
    return [{ text, cites: found.map((e) => e.id) }];
  });
  const exposures = agree(
    answers.map((a) =>
      a.exposures.map((e) => ({ ...e, key: e.exposure.trim(), text: e.reason, risks: "" })),
    ),
    new Map(input.exposures.map((e) => [e.exposure, new Map([...shared, ...factsOf(e)])])),
  );
  return { regime, drivers: drivers.slice(0, MAX_DRIVERS), exposures, samples: answers.length };
}

// ---------------------------------------------------------------------------
// Stage 2: instrument research
// ---------------------------------------------------------------------------

/**
 * What the model makes of each instrument, by symbol. One it said nothing
 * usable about is absent, and so is one without a fund to compare it with.
 */
export async function runResearch(
  ctx: StageContext,
  items: readonly ResearchItem[],
  registry: Registry,
): Promise<Map<string, Consensus>> {
  const out = new Map<string, Consensus>();
  const asked = items
    .filter((i) => i.versus !== null && comparable(i.facts, i.versus.facts))
    .slice(0, BATCH_SIZE * MAX_BATCHES);
  for (let i = 0; i < asked.length; i += BATCH_SIZE) {
    const batch = asked.slice(i, i + BATCH_SIZE);
    const llm = await ctx.resolve("invest-research");
    const answers = await ensemble(ctx, llm, "research", researchPrompt(batch), ResearchAnswer);
    const rated = agree(
      answers.map((a) =>
        a.instruments.map((r) => ({ ...r, key: r.symbol.trim().toUpperCase(), text: r.thesis })),
      ),
      new Map(
        batch.map((b) => [
          b.candidate.symbol,
          shownEvidence(registry, b.headlines, b.facts, b.versus?.facts ?? []),
        ]),
      ),
    );
    for (const [symbol, c] of rated) out.set(symbol, c);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stage 3: the explanation
// ---------------------------------------------------------------------------

export interface ExplainRequest {
  input: ExplainInput;
  plan: TierPlan;
  /** Where the prompt's headlines are found; the rest of what it may cite is in `input`. */
  registry: Registry;
}

export interface Explained {
  /** Null when nothing usable came back. */
  explanation: Explanation | null;
  prompt: string;
  answer: unknown;
  repairs: number;
  issues: Issue[];
  notes: ValidationNote[];
  error: "prompt_too_long" | "invalid_answer" | null;
  /** The model stopped answering during the repair: the first answer stands. */
  outage: unknown;
  /** A local model explains and nothing more: its words aren't worth a second opinion from itself. */
  isLocal: boolean;
  /** To ask for a rewrite of what the critic rejects. */
  rewrite: ((issues: readonly Issue[]) => Promise<Explanation | null>) | null;
}

const NOT_JSON: Issue = {
  code: "invalid_answer",
  detail: "The answer was not JSON matching the schema.",
};

interface Round {
  answer: unknown;
  /** Null when the answer has nothing usable. */
  checked: Checked | null;
  issues: Issue[];
  notes: ValidationNote[];
}

async function explainOnce(
  ctx: StageContext,
  llm: LlmHandle,
  req: ExplainRequest,
  built: BuiltPrompt,
): Promise<Round> {
  try {
    const answer = await ask(ctx, llm, "explain", built, ExplainAnswer);
    const checked = checkExplanation(answer, req.plan, req.registry);
    return {
      answer,
      checked: isEmpty(checked.explanation) ? null : checked,
      issues: checked.issues,
      notes: checked.notes,
    };
  } catch (err) {
    if (!(err instanceof LlmBadAnswer)) throw err;
    return { answer: err.text, checked: null, issues: [NOT_JSON], notes: [] };
  }
}

async function explainWith(
  ctx: StageContext,
  llm: LlmHandle,
  req: ExplainRequest,
): Promise<Explained> {
  const { input } = req;
  const built = explainPrompt(input);
  const shown = shownEvidence(
    req.registry,
    input.headlines,
    input.rows.flatMap((r) => r.facts),
    input.market,
    input.investor,
    input.plan,
  );
  const request = { ...req, registry: shown };
  const again = async (from: Round, issues: readonly Issue[]): Promise<Round | null> => {
    const prompt = repairPrompt(built.prompt, from.answer, issues, MAX_REPAIR_ECHO);
    try {
      return await explainOnce(ctx, llm, request, { ...built, prompt });
    } catch (err) {
      // The answer echoed back can outgrow the window the first prompt fit.
      if (err instanceof LlmPromptTooLong) return null;
      throw err;
    }
  };

  let round = await explainOnce(ctx, llm, request, built);
  let repairs = 0;
  let outage: unknown = null;
  if (round.issues.length > 0) {
    try {
      const second = await again(round, round.issues);
      if (second) {
        repairs = 1;
        round = repaired(round, second, req.plan);
      }
    } catch (err) {
      outage = err;
    }
  }
  const last = round;
  const explanation = last.checked?.explanation ?? null;
  return {
    explanation,
    prompt: built.prompt,
    answer: last.answer,
    repairs,
    issues: last.issues,
    notes: last.notes,
    error: explanation ? null : "invalid_answer",
    outage,
    isLocal: llm.info.isLocal,
    rewrite:
      explanation && !outage
        ? async (issues) => (await again(last, issues))?.checked?.explanation ?? null
        : null,
  };
}

/** The repair over the first answer: what it left out or got wrong doesn't cost what was right. */
function repaired(first: Round, second: Round, plan: TierPlan): Round {
  if (!first.checked) return second;
  if (!second.checked) return first;
  const checked = mergeRepair(second.checked, first.checked.explanation, plan);
  return { ...second, checked, issues: checked.issues };
}

/** The words for a tier's plan; asks once more with fewer headlines when the prompt doesn't fit. */
export async function explain(ctx: StageContext, req: ExplainRequest): Promise<Explained> {
  const llm = await ctx.resolve("invest-explain");
  const { headlines } = req.input;
  const smaller = {
    ...req,
    input: { ...req.input, headlines: headlines.slice(0, FEW_HEADLINES), known: [] },
  };
  for (const attempt of [req, smaller]) {
    try {
      return await explainWith(ctx, llm, attempt);
    } catch (err) {
      if (!(err instanceof LlmPromptTooLong)) throw err;
    }
  }
  return {
    explanation: null,
    prompt: "",
    answer: null,
    repairs: 0,
    issues: [],
    notes: [],
    error: "prompt_too_long",
    outage: null,
    isLocal: llm.info.isLocal,
    rewrite: null,
  };
}

// ---------------------------------------------------------------------------
// Stage 4: the critic
// ---------------------------------------------------------------------------

export interface Critique {
  /** The claims that passed. */
  explanation: Explanation;
  /** Claims checked, rejected at first, and dropped in the end. */
  checked: number;
  rejected: number;
  dropped: number;
  /** One rewrite was asked for. */
  repaired: boolean;
  issues: Issue[];
  /** The model stopped answering after the first check: what it had rejected stays out. */
  outage: unknown;
}

/** The claims the critic rejects, with why. A claim it says nothing about stands unconfirmed: rejected. */
async function rejections(
  ctx: StageContext,
  llm: LlmHandle,
  claims: readonly PlacedClaim[],
  plan: readonly Evidence[],
): Promise<Map<string, string> | null> {
  if (claims.length === 0) return new Map();
  let answer: CriticAnswer;
  try {
    answer = await ask(ctx, llm, "critic", criticPrompt(claims, plan), CriticAnswer);
  } catch (err) {
    if (err instanceof LlmBadAnswer) return null;
    throw err;
  }
  const supported = (v: { verdict: string }) => v.verdict.trim().toLowerCase() === "supported";
  const out = new Map<string, string>();
  for (const c of claims) {
    // A claim checked twice with different answers isn't confirmed, whichever came last.
    const own = answer.checks.filter((v) => v.claim.trim().toUpperCase() === c.id);
    if (own.length > 0 && own.every(supported)) continue;
    const against = own.find((v) => !supported(v));
    out.set(
      c.id,
      (against && tidy(against.problem)) || "It could not be confirmed from the facts it cites.",
    );
  }
  return out;
}

const keyOf = (c: Claim, about: string) => `${about} ${claimKey(c)}`;

/**
 * Claims that were lost: in each section, the rejected ones nothing took the
 * place of, or the new ones that didn't pass either, whichever are more.
 */
function lostClaims(
  rejected: readonly PlacedClaim[],
  fresh: readonly PlacedClaim[],
  passes: (c: PlacedClaim) => boolean,
): number {
  let lost = 0;
  for (const about of new Set([...rejected, ...fresh].map((c) => c.about))) {
    const here = (c: PlacedClaim) => c.about === about;
    const added = fresh.filter(here);
    const passed = added.filter(passes).length;
    lost += Math.max(rejected.filter(here).length - passed, added.length - passed);
  }
  return lost;
}

/**
 * Checks an explanation and keeps what holds. Null when the critic gave no
 * usable answer: nothing was checked then.
 */
export async function critique(
  ctx: StageContext,
  explanation: Explanation,
  rewrite: Explained["rewrite"],
  plan: readonly Evidence[],
): Promise<Critique | null> {
  const llm = await ctx.resolve("invest-critic");
  const claims = listClaims(explanation);
  const first = await rejections(ctx, llm, claims, plan);
  if (!first) return null;
  const issues = claims.flatMap((c): Issue[] => {
    const problem = first.get(c.id);
    return problem === undefined
      ? []
      : [{ code: "rejected_claim", detail: `${c.about}: "${c.text}" — ${problem}` }];
  });
  const bad = claims.filter((c) => first.has(c.id));
  const refused = new Set(bad.map((c) => keyOf(c, c.about)));
  // By its words and facts, so a claim written twice and rejected once is out.
  const passed = new Set(claims.map((c) => keyOf(c, c.about)).filter((k) => !refused.has(k)));
  const surviving = filterClaims(explanation, (c, about) => passed.has(keyOf(c, about)));
  const kept: Critique = {
    explanation: surviving,
    checked: claims.length,
    rejected: first.size,
    dropped: first.size,
    repaired: false,
    issues,
    outage: null,
  };
  if (first.size === 0 || !rewrite) return kept;
  try {
    const rewritten = await rewrite(issues);
    if (!rewritten) return kept;
    // Only what is new needs checking; what was rejected word for word stays rejected.
    const fresh = listClaims(rewritten).filter((c) => !passed.has(keyOf(c, c.about)));
    const changed = fresh.filter((c) => !refused.has(keyOf(c, c.about)));
    const second = await rejections(ctx, llm, changed, plan);
    for (const c of changed) if (second && !second.has(c.id)) passed.add(keyOf(c, c.about));
    const passes = (c: Claim, about: string) => passed.has(keyOf(c, about));
    return {
      ...kept,
      // What passed stays, whatever the rewrite left out; what it adds goes after.
      explanation: addClaims(surviving, filterClaims(rewritten, passes)),
      dropped: lostClaims(bad, fresh, (c) => passes(c, c.about)),
      repaired: true,
    };
  } catch (err) {
    return { ...kept, outage: err };
  }
}
