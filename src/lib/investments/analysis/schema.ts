import { z } from "zod";

/**
 * The shapes the model answers in, one per stage. Deliberately permissive (no
 * length limits, no enums, no ranges): a long text, an unknown symbol or a
 * view of 3 must not fail parsing, since code trims, clamps and resolves
 * them, and asks for a repair in words when it can't.
 *
 * No shape has a weight in it: the model gives opinions and words, and code
 * decides how much of anything the plan holds.
 */

/** One statement and the ids of the facts behind it. */
const ClaimAnswer = z.object({ text: z.string(), cites: z.array(z.string()) });
export type ClaimAnswer = z.infer<typeof ClaimAnswer>;

/** Stage 1: the market as a whole, the same for every tier. */
export const BriefAnswer = z.object({
  /** One of REGIMES. */
  regime: z.string(),
  drivers: z.array(ClaimAnswer),
  exposures: z.array(
    z.object({
      exposure: z.string(),
      /** −2 (much worse than the sleeve's main fund) to +2 (much better). */
      view: z.number(),
      /** 0–1. */
      confidence: z.number(),
      reason: z.string(),
      cites: z.array(z.string()),
    }),
  ),
});
export type BriefAnswer = z.infer<typeof BriefAnswer>;

/** Stage 2: a batch of instruments. */
export const ResearchAnswer = z.object({
  instruments: z.array(
    z.object({
      symbol: z.string(),
      view: z.number(),
      confidence: z.number(),
      thesis: z.string(),
      risks: z.string(),
      cites: z.array(z.string()),
    }),
  ),
});
export type ResearchAnswer = z.infer<typeof ResearchAnswer>;

/** Stage 3: the words for one tier's plan. */
export const ExplainAnswer = z.object({
  holdings: z.array(z.object({ symbol: z.string(), claims: z.array(ClaimAnswer) })),
  summary: z.array(ClaimAnswer),
  continuity: z.array(ClaimAnswer),
  /** Symbols outside the plan and the candidates worth looking at; never in the plan. */
  proposals: z.array(z.object({ symbol: z.string(), reason: z.string() })),
});
export type ExplainAnswer = z.infer<typeof ExplainAnswer>;

/** Stage 4: an independent check of those words. */
export const CriticAnswer = z.object({
  checks: z.array(
    z.object({
      /** The claim's id ("C3"). */
      claim: z.string(),
      /** "supported", "unsupported" or "contradicted". */
      verdict: z.string(),
      /** What is wrong, in one sentence; empty when supported. */
      problem: z.string(),
    }),
  ),
});
export type CriticAnswer = z.infer<typeof CriticAnswer>;
