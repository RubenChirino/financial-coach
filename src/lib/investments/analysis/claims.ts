import { cleanText } from "../text";
import type { CandidateSource } from "./candidates";
import { type Evidence, type Registry, resolveCites, withoutInlineIds } from "./evidence";
import type { ClaimAnswer, ExplainAnswer } from "./schema";
import { DEFAULT_STATS, type StatValue, statValues } from "./stat-keys";
import {
  type Issue,
  MAX_CONTINUITY_CHARS,
  MAX_REASON_CHARS,
  MAX_SUMMARY_CHARS,
  type PlanHolding,
  type ResolvedSource,
  type TierPlan,
  type ValidationNote,
} from "./validate";

/**
 * Code's check of an explanation, and the way its words join a plan. Pure.
 *
 * An explanation is a list of claims, each with the ids of its facts, so a
 * bad one can be dropped without losing the rest. Nothing here can change
 * what the plan holds.
 */

const MAX_CLAIM_CHARS = 320;
const MAX_CLAIMS = { holding: 3, summary: 4, continuity: 4 };
const MAX_STATS_PER_HOLDING = 6;
const MAX_SOURCES_PER_HOLDING = 4;

export interface Claim {
  text: string;
  cites: Evidence[];
}

export interface Explanation {
  /** By symbol, for the plan's holdings only. */
  holdings: Map<string, Claim[]>;
  summary: Claim[];
  continuity: Claim[];
}

export interface Checked {
  explanation: Explanation;
  issues: Issue[];
  notes: ValidationNote[];
}

const HAS_DIGIT = /\d/;

/** A minus or plus counts as a sign only where no word or number ends: "2-3%" is a range. */
const FIGURE = /(?:(?<![\p{L}\d.,)%])[-−+])?\d+(?:[.,]\d+)*/gu;

/** 1, -1, or 0 for a figure written without a sign. */
const signOf = (figure: string) => (/^[-−]/.test(figure) ? -1 : figure.startsWith("+") ? 1 : 0);

/** The ways to read a written figure, sign aside: "3,1" is 3.1, and "5.000" may be 5 or 5000. */
function readings(figure: string): { value: number; decimals: number }[] {
  const parts = figure.replace(/^[-−+]/, "").split(/[.,]/);
  const whole = { value: Number(parts.join("")), decimals: 0 };
  if (parts.length === 1) return [whole];
  const last = parts.at(-1) ?? "";
  const decimal = {
    value: Number(`${parts.slice(0, -1).join("")}.${last}`),
    decimals: last.length,
  };
  return last.length === 3 ? [decimal, whole] : [decimal];
}

/**
 * Whether every figure in a text is in one of the facts it cites, rounded or
 * not, in either decimal style. Two opposite signs are two figures; one without
 * a sign goes with either, as in "it fell 3%" over "-3.1%". It says nothing
 * about what the figure is said to mean; it only stops one that came from nowhere.
 */
export function figuresGrounded(text: string, cites: readonly Pick<Evidence, "text">[]): boolean {
  const known = cites.flatMap((c) =>
    (c.text.match(FIGURE) ?? []).flatMap((f) =>
      readings(f).map((r) => ({ value: r.value, sign: signOf(f) })),
    ),
  );
  return (text.match(FIGURE) ?? []).every((f) =>
    readings(f).some(({ value, decimals }) =>
      known.some(
        (k) =>
          Math.abs(k.value - value) <= 0.5 * 10 ** -decimals + 1e-9 && k.sign * signOf(f) !== -1,
      ),
    ),
  );
}

/** A claim is its words and what they rest on: the same words over other facts are another claim. */
export const claimKey = (c: Claim) =>
  JSON.stringify([c.text, c.cites.map((e) => e.id).sort((a, b) => a.localeCompare(b))]);

function checkClaims(
  raw: readonly ClaimAnswer[],
  about: string,
  max: number,
  registry: Registry,
  out: Pick<Checked, "issues" | "notes">,
): Claim[] {
  const claims: Claim[] = [];
  for (const c of raw) {
    const text = cleanText(withoutInlineIds(c.text), MAX_CLAIM_CHARS);
    if (!text) continue;
    const { found, unknown } = resolveCites(c.cites, registry);
    if (unknown > 0) out.notes.push({ code: "dropped_citation", symbol: about });
    if (found.length === 0 && HAS_DIGIT.test(text)) {
      out.issues.push({
        code: "uncited_number",
        detail: `${about}: "${text}" has a number but cites no known fact. Cite the fact it comes from, or leave the number out.`,
      });
      continue;
    }
    const claim = { text, cites: found };
    if (claims.length < max && !claims.some((c) => claimKey(c) === claimKey(claim))) {
      claims.push(claim);
    }
  }
  return claims;
}

/** The usable claims of an answer, and what to ask a repair for. */
export function checkExplanation(
  answer: ExplainAnswer,
  plan: Pick<TierPlan, "holdings">,
  registry: Registry,
): Checked {
  const out: Checked = {
    explanation: { holdings: new Map(), summary: [], continuity: [] },
    issues: [],
    notes: [],
  };
  const planned = new Map(plan.holdings.map((h) => [h.symbol.toUpperCase(), h.symbol]));
  const raw = new Map<string, ClaimAnswer[]>();
  for (const h of answer.holdings) {
    const symbol = planned.get(h.symbol.trim().toUpperCase());
    if (!symbol) {
      out.notes.push({ code: "dropped_symbol", symbol: cleanText(h.symbol, 24) });
      continue;
    }
    raw.set(symbol, [...(raw.get(symbol) ?? []), ...h.claims]);
  }
  for (const { symbol } of plan.holdings) {
    const claims = checkClaims(raw.get(symbol) ?? [], symbol, MAX_CLAIMS.holding, registry, out);
    if (claims.length > 0) out.explanation.holdings.set(symbol, claims);
  }
  out.explanation.summary = checkClaims(
    answer.summary,
    "summary",
    MAX_CLAIMS.summary,
    registry,
    out,
  );
  out.explanation.continuity = checkClaims(
    answer.continuity,
    "continuity",
    MAX_CLAIMS.continuity,
    registry,
    out,
  );
  out.issues.push(...gaps(out.explanation, plan));
  return out;
}

/** What an explanation still has to say about the plan. */
function gaps(e: Explanation, plan: Pick<TierPlan, "holdings">): Issue[] {
  const out: Issue[] = plan.holdings
    .filter((h) => !e.holdings.has(h.symbol))
    .map((h) => ({
      code: "missing_reason",
      detail: `${h.symbol} is in the plan but has no usable claim on why.`,
    }));
  if (e.summary.length === 0) {
    out.push({ code: "missing_summary", detail: "`summary` has no usable claim." });
  }
  return out;
}

/** The first explanation, with the second's claims wherever the first has none. */
export function mergeExplanations(a: Explanation, b: Explanation): Explanation {
  const or = (x: Claim[], y: Claim[]) => (x.length > 0 ? x : y);
  return {
    holdings: new Map([...b.holdings, ...a.holdings]),
    summary: or(a.summary, b.summary),
    continuity: or(a.continuity, b.continuity),
  };
}

/** An explanation with more claims after its own, up to each section's limit and none twice. */
export function addClaims(to: Explanation, more: Explanation): Explanation {
  const join = (own: readonly Claim[], extra: readonly Claim[], max: number) => {
    const out = [...own];
    for (const c of extra) {
      if (out.length < max && !out.some((o) => claimKey(o) === claimKey(c))) out.push(c);
    }
    return out;
  };
  const symbols = new Set([...to.holdings.keys(), ...more.holdings.keys()]);
  return {
    holdings: new Map(
      [...symbols].map((s) => [
        s,
        join(to.holdings.get(s) ?? [], more.holdings.get(s) ?? [], MAX_CLAIMS.holding),
      ]),
    ),
    summary: join(to.summary, more.summary, MAX_CLAIMS.summary),
    continuity: join(to.continuity, more.continuity, MAX_CLAIMS.continuity),
  };
}

/** A repair, keeping what the answer before it got right and the repair left out. */
export function mergeRepair(
  repair: Checked,
  before: Explanation,
  plan: Pick<TierPlan, "holdings">,
): Checked {
  const explanation = mergeExplanations(repair.explanation, before);
  const others = repair.issues.filter(
    (i) => i.code !== "missing_reason" && i.code !== "missing_summary",
  );
  return { ...repair, explanation, issues: [...others, ...gaps(explanation, plan)] };
}

export interface PlacedClaim extends Claim {
  /** "C1", "C2"…, in reading order. */
  id: string;
  about: string;
}

export function listClaims(e: Explanation): PlacedClaim[] {
  const rows = [
    ...[...e.holdings].flatMap(([about, claims]) => claims.map((c) => ({ ...c, about }))),
    ...e.summary.map((c) => ({ ...c, about: "summary" })),
    ...e.continuity.map((c) => ({ ...c, about: "continuity" })),
  ];
  return rows.map((c, i) => ({ ...c, id: `C${i + 1}` }));
}

/** The explanation with only the claims `keep` accepts. */
export function filterClaims(e: Explanation, keep: (c: Claim, about: string) => boolean) {
  const own = (claims: readonly Claim[], about: string) => claims.filter((c) => keep(c, about));
  const holdings = new Map<string, Claim[]>();
  for (const [symbol, claims] of e.holdings) {
    const left = own(claims, symbol);
    if (left.length > 0) holdings.set(symbol, left);
  }
  return {
    holdings,
    summary: own(e.summary, "summary"),
    continuity: own(e.continuity, "continuity"),
  };
}

/** Nothing to show at all. What is still missing from the rest is up to `gaps`. */
export const isEmpty = (e: Explanation) =>
  e.holdings.size === 0 && e.summary.length === 0 && e.continuity.length === 0;

const prose = (claims: readonly Claim[], max: number) =>
  cleanText(claims.map((c) => c.text).join(" "), max) || null;

type StatSource = Pick<CandidateSource, "stats" | "terBps" | "beta" | "fundamentals">;

/** The statistics a holding's claims cite, or the usual ones when they cite none. */
function citedStats(claims: readonly Claim[], symbol: string, source: StatSource | undefined) {
  const out: StatValue[] = [];
  for (const e of claims.flatMap((c) => c.cites)) {
    if (e.stat && e.symbol === symbol && !out.includes(e.stat)) out.push(e.stat);
  }
  if (out.length > 0) return out.slice(0, MAX_STATS_PER_HOLDING);
  if (!source) return null;
  return statValues(source.stats, source).filter((s) => DEFAULT_STATS.includes(s.key));
}

function citedSources(claims: readonly Claim[]): ResolvedSource[] {
  const out: ResolvedSource[] = [];
  for (const e of claims.flatMap((c) => c.cites)) {
    if (e.source && !out.includes(e.source)) out.push(e.source);
  }
  return out.slice(0, MAX_SOURCES_PER_HOLDING);
}

/** The plan with its words: same holdings, same weights. */
export function withExplanation(
  plan: TierPlan,
  e: Explanation,
  sourceOf: (listingId: number) => StatSource | undefined,
): TierPlan {
  return {
    ...plan,
    origin: "llm",
    holdings: plan.holdings.map((h): PlanHolding => {
      const claims = e.holdings.get(h.symbol) ?? [];
      return {
        ...h,
        reason: prose(claims, MAX_REASON_CHARS),
        stats: citedStats(claims, h.symbol, sourceOf(h.listingId)) ?? h.stats,
        sources: citedSources(claims),
      };
    }),
    summary: prose(e.summary, MAX_SUMMARY_CHARS),
    continuity: prose(e.continuity, MAX_CONTINUITY_CHARS),
  };
}
