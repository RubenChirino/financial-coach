import { isStatKey, type StatValue } from "../analysis/stat-keys";
import type { ResolvedSource } from "../analysis/validate";
import { capText, plainText } from "../text";
import { REVIEW_ACTIONS, type ReviewAction } from "./prompt";
import type { ReviewAnswer } from "./schema";

/**
 * Checks a review answer against what the model was shown. Pure.
 *
 * Each decision must name a holding of the batch, once, with a known action.
 * Valid decisions are kept even when others fail, so a repair only has to
 * cover what is missing. Text is cleaned and capped; stat keys resolve to
 * the values code computed, headline ids to stored links, and anything else
 * is dropped.
 */

export const MAX_REASON_CHARS = 600;
export const MAX_COUNTERPOINT_CHARS = 240;
const MAX_STATS = 6;
const MAX_SOURCES = 4;

export interface ReviewTarget {
  securityId: number;
  symbol: string;
  stats: StatValue[];
  /** Headline ids shown for this holding. */
  headlineIds: ReadonlySet<string>;
}

export interface ReviewDecision {
  securityId: number;
  symbol: string;
  action: ReviewAction;
  reason: string;
  counterpoint: string | null;
  stats: StatValue[];
  sources: ResolvedSource[];
}

export type ReviewIssueCode =
  | "unknown_symbol"
  | "duplicate_symbol"
  | "unknown_action"
  | "missing_holding"
  | "empty_reason";

export interface ReviewIssue {
  code: ReviewIssueCode;
  /** English, for the repair prompt. */
  detail: string;
}

export interface ReviewValidation {
  decisions: ReviewDecision[];
  issues: ReviewIssue[];
  /** Citations dropped because they weren't shown for that holding. */
  dropped: number;
}

function isAction(value: string): value is ReviewAction {
  return (REVIEW_ACTIONS as readonly string[]).includes(value);
}

export function validateReview(
  answer: ReviewAnswer,
  targets: readonly ReviewTarget[],
  headlines: ReadonlyMap<string, ResolvedSource>,
): ReviewValidation {
  const bySymbol = new Map(targets.map((t) => [t.symbol.toUpperCase(), t]));
  const decided = new Set<number>();
  const decisions: ReviewDecision[] = [];
  const issues: ReviewIssue[] = [];
  let dropped = 0;

  for (const d of answer.decisions) {
    const symbol = d.symbol.trim().toUpperCase();
    const target = bySymbol.get(symbol);
    if (!target) {
      issues.push({
        code: "unknown_symbol",
        detail: `${capText(plainText(d.symbol), 24)} is not in HOLDINGS; use only the listed symbols.`,
      });
      continue;
    }
    if (decided.has(target.securityId)) {
      issues.push({
        code: "duplicate_symbol",
        detail: `${target.symbol} has more than one decision; give exactly one.`,
      });
      continue;
    }
    const action = d.action.trim().toLowerCase();
    if (!isAction(action)) {
      issues.push({
        code: "unknown_action",
        detail: `${target.symbol}: action must be one of ${REVIEW_ACTIONS.join(", ")}.`,
      });
      continue;
    }
    const reason = capText(plainText(d.reason), MAX_REASON_CHARS);
    if (reason.length === 0) {
      issues.push({
        code: "empty_reason",
        detail: `${target.symbol}: explain the decision in reason.`,
      });
      continue;
    }
    const counterpoint = capText(plainText(d.counterpoint), MAX_COUNTERPOINT_CHARS);
    const statsByKey = new Map(target.stats.map((s) => [s.key, s]));
    const stats: StatValue[] = [];
    for (const raw of d.stats) {
      const key = raw.trim();
      const stat = isStatKey(key) ? statsByKey.get(key) : undefined;
      if (stat && !stats.includes(stat)) stats.push(stat);
      else dropped += 1;
    }
    const sources: ResolvedSource[] = [];
    for (const raw of d.sources) {
      const id = raw.trim().toUpperCase();
      const source = target.headlineIds.has(id) ? headlines.get(id) : undefined;
      if (source && !sources.includes(source)) sources.push(source);
      else dropped += 1;
    }
    decided.add(target.securityId);
    decisions.push({
      securityId: target.securityId,
      symbol: target.symbol,
      action,
      reason,
      counterpoint: counterpoint.length > 0 ? counterpoint : null,
      stats: stats.slice(0, MAX_STATS),
      sources: sources.slice(0, MAX_SOURCES),
    });
  }
  for (const t of targets) {
    if (!decided.has(t.securityId)) {
      issues.push({ code: "missing_holding", detail: `Add a decision for ${t.symbol}.` });
    }
  }
  return { decisions, issues, dropped };
}
