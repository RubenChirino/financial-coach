import "server-only";

import type { Baseline } from "../baseline";
import type { Headline } from "../news";
import type { Sleeve, Tier } from "../types";
import type { Candidate } from "./candidates";
import {
  type Evidence,
  headlineEvidence,
  instrumentEvidence,
  type Registry,
  registryOf,
} from "./evidence";
import { blend, type Consensus, type Rating } from "./opinions";
import type { PromptHeadline } from "./prompt";
import type { QuantResult } from "./quant";
import { researchHash, type StoredOpinion } from "./research-cache";
import type { Anchor, ExplainRow, ExposureRow, ResearchItem } from "./stage-prompts";
import {
  BATCH_SIZE,
  MAX_BATCHES,
  type MarketBrief,
  runBrief,
  runResearch,
  type StageContext,
} from "./stages";
import type { ResolvedSource, TierPlan } from "./validate";

/**
 * What the model is asked about a run's candidates, and what its answers
 * become: a rating per instrument for the optimizer, and the material an
 * explanation is written from.
 *
 * The questions are about public data only and are the same whoever asks, but
 * for the language of the brief: holdings, money and profile stay out of them.
 */

const DAY_MS = 86_400_000;
const GENERAL_HEADLINES = 40;
const EXPLAIN_HEADLINES = 25;

/** A tier before the model has said anything. */
export interface Draft {
  tier: Tier;
  baseline: Baseline;
  candidates: Candidate[];
  /** The risk model and the optimizer's plan; null without enough history. */
  quant: QuantResult | null;
  plan: TierPlan;
}

export interface NewsDesk {
  general: readonly Headline[];
  /** By security. */
  company: ReadonlyMap<number, readonly Headline[]>;
}

const idOf = (h: Headline) => `N${h.id}`;

export function toSource(h: Headline): ResolvedSource {
  return {
    id: idOf(h),
    title: h.title,
    url: h.url,
    publisher: h.publisher,
    publishedAt: h.publishedAt,
  };
}

const toPrompt = (h: Headline, now: number): PromptHeadline => ({
  id: idOf(h),
  title: h.title,
  publisher: h.publisher,
  ageDays: (now - h.publishedAt) / DAY_MS,
});

/** Everything that is true whoever asks: instruments, market, assumptions and headlines. */
export function publicEvidence(
  drafts: readonly Draft[],
  market: readonly Evidence[],
  assumptions: readonly Evidence[],
  news: NewsDesk,
): Registry {
  const candidates = new Map(drafts.flatMap((d) => d.candidates).map((c) => [c.listingId, c]));
  return registryOf(
    [...candidates.values()].flatMap(instrumentEvidence),
    market,
    assumptions,
    headlineEvidence([...news.general, ...[...news.company.values()].flat()].map(toSource)),
  );
}

/** Tilts and satellites of every tier, each once, best score first. */
function contenders(drafts: readonly Draft[]): Candidate[] {
  const seen = new Map<number, Candidate>();
  for (const c of drafts.flatMap((d) => d.candidates)) {
    if (c.kind !== "core" && c.fresh !== false && !seen.has(c.listingId)) seen.set(c.listingId, c);
  }
  const score = (c: Candidate) => c.factors?.composite ?? Number.NEGATIVE_INFINITY;
  return [...seen.values()].sort((a, b) =>
    score(a) === score(b) ? a.symbol.localeCompare(b.symbol) : score(b) - score(a),
  );
}

/** The fund each instrument would sit next to, with its facts; null when no tier has one. */
function anchorFinder(drafts: readonly Draft[]): (c: Pick<Candidate, "sleeve">) => Anchor | null {
  const anchors = new Map<Sleeve, Anchor>();
  for (const d of drafts) {
    for (const l of d.baseline.lines) {
      const fund = d.candidates.find((c) => c.listingId === l.pick?.item.listingId);
      if (fund) anchors.set(l.sleeve, { symbol: fund.symbol, facts: instrumentEvidence(fund) });
    }
  }
  return (c) => anchors.get(c.sleeve === "satellite" ? "core_equity" : c.sleeve) ?? null;
}

function exposureRows(
  funds: readonly Candidate[],
  anchorOf: ReturnType<typeof anchorFinder>,
): ExposureRow[] {
  const rows = new Map<string, ExposureRow>();
  for (const c of funds) {
    const versus = anchorOf(c);
    if (c.kind === "stock" || !c.exposureKey || !versus || rows.has(c.exposureKey)) continue;
    rows.set(c.exposureKey, {
      exposure: c.exposureKey,
      versus,
      fund: c.symbol,
      facts: instrumentEvidence(c),
    });
  }
  return [...rows.values()];
}

/** The model's reading of the market and the instruments. */
export interface Views {
  brief: MarketBrief | null;
  /** By symbol. */
  research: Map<string, StoredOpinion>;
  /** By listing: every opinion, a neutral one included. */
  opinions: Map<number, Rating>;
  /** By listing: the ones that say something, which the optimizer is given. */
  ratings: Map<number, Rating>;
  /** Opinions reused from an earlier run today. */
  reused: number;
}

export interface ViewsInput {
  drafts: readonly Draft[];
  market: readonly Evidence[];
  assumptions: readonly Evidence[];
  news: NewsDesk;
  registry: Registry;
  now: number;
  language: "en" | "es";
  onStep: (step: "brief" | "research") => void;
  /** Opinions the same model gave earlier today, by `researchHash`. */
  cached: (model: string) => Promise<ReadonlyMap<string, StoredOpinion>>;
}

/**
 * Stages 1 and 2. Null when there is nothing to rate, no optimizer to use a
 * rating, or the model is local: one small model asked once is not a second
 * opinion worth acting on. Throws when the model stops answering, so a
 * half-finished round of research never tilts a plan.
 */
export async function gatherViews(ctx: StageContext, input: ViewsInput): Promise<Views | null> {
  const { drafts, news, registry, now } = input;
  const rated = contenders(drafts);
  if (rated.length === 0 || drafts.every((d) => d.quant === null)) return null;
  // Asked before resolving: a brief that is never sent mustn't use up the hour's.
  if (ctx.model.isLocal) return null;
  const llm = await ctx.resolve("invest-brief");
  const anchorOf = anchorFinder(drafts);

  input.onStep("brief");
  const brief = await runBrief(
    ctx,
    llm,
    {
      market: input.market,
      assumptions: input.assumptions,
      exposures: exposureRows(rated, anchorOf),
      headlines: news.general.slice(0, GENERAL_HEADLINES).map((h) => toPrompt(h, now)),
      language: input.language,
    },
    registry,
  );

  input.onStep("research");
  const items = rated.slice(0, BATCH_SIZE * MAX_BATCHES).map(
    (candidate): ResearchItem => ({
      candidate,
      facts: instrumentEvidence(candidate),
      versus: anchorOf(candidate),
      headlines: (news.company.get(candidate.securityId) ?? []).map((h) => toPrompt(h, now)),
    }),
  );
  const hashes = new Map(items.map((i) => [i.candidate.symbol, researchHash(i)]));
  const cached = await input.cached(ctx.model.model);
  const research = new Map<string, StoredOpinion>();
  for (const [symbol, hash] of hashes) {
    const hit = cached.get(hash);
    if (hit) research.set(symbol, hit);
  }
  const reused = research.size;
  const asked = await runResearch(
    ctx,
    items.filter((i) => !research.has(i.candidate.symbol)),
    registry,
  );
  for (const [symbol, c] of asked) {
    research.set(symbol, { ...c, hash: hashes.get(symbol) as string });
  }
  const opinions = opinionsOf(rated, brief, research);
  const ratings = new Map([...opinions].filter(([, r]) => r.view !== 0 && r.confidence > 0));
  return { brief, research, opinions, ratings, reused };
}

function opinionsOf(
  rated: readonly Candidate[],
  brief: MarketBrief | null,
  research: ReadonlyMap<string, Consensus>,
): Map<number, Rating> {
  const out = new Map<number, Rating>();
  for (const c of rated) {
    const exposure = c.kind === "stock" ? undefined : brief?.exposures.get(c.exposureKey ?? "");
    const rating = blend(research.get(c.symbol) ?? null, exposure ?? null);
    if (rating) out.set(c.listingId, { view: rating.view, confidence: rating.confidence });
  }
  return out;
}

/** The plan's instruments with their facts and what the research made of them. */
export function explainRows(
  plan: Pick<TierPlan, "holdings">,
  candidates: readonly Candidate[],
  views: Views | null,
): ExplainRow[] {
  const byId = new Map(candidates.map((c) => [c.listingId, c]));
  return plan.holdings.flatMap((h) => {
    const candidate = byId.get(h.listingId);
    if (!candidate) return [];
    return [
      {
        candidate,
        facts: instrumentEvidence(candidate),
        opinion: views?.research.get(h.symbol) ?? null,
      },
    ];
  });
}

/** Headlines an explanation may use: those that moved an opinion, the plan's companies, then the newest. */
export function explainHeadlines(
  plan: Pick<TierPlan, "holdings">,
  news: NewsDesk,
  views: Views | null,
  now: number,
): PromptHeadline[] {
  const company = plan.holdings.flatMap((h) => [...(news.company.get(h.securityId) ?? [])]);
  const all = [...company, ...news.general];
  const cited = new Set([
    ...(views?.brief?.drivers.flatMap((d) => d.cites) ?? []),
    ...plan.holdings.flatMap((h) => views?.research.get(h.symbol)?.cites ?? []),
  ]);
  const ordered = [...all.filter((h) => cited.has(idOf(h))), ...all];
  const seen = new Map(ordered.map((h) => [h.id, h]));
  return [...seen.values()].slice(0, EXPLAIN_HEADLINES).map((h) => toPrompt(h, now));
}
