import { z } from "zod";

/**
 * The shape the model answers in. Deliberately permissive (no length limits,
 * no enums): a long reason or an unknown symbol must not fail parsing, since
 * validation trims, resolves and, when needed, asks for a repair in words the
 * model can act on.
 */
export const AnalysisAnswer = z.object({
  holdings: z.array(
    z.object({
      symbol: z.string(),
      /** Percent of the whole portfolio. */
      weight: z.number(),
      reason: z.string(),
      /** Stat keys from the candidate's line ("ret1y"). */
      stats: z.array(z.string()),
      /** Headline ids ("N3"). */
      sources: z.array(z.string()),
    }),
  ),
  summary: z.string(),
  continuity: z.string(),
  /** Symbols outside CANDIDATES the model suggests looking at; never in the plan. */
  proposals: z.array(z.object({ symbol: z.string(), reason: z.string() })),
});
export type AnalysisAnswer = z.infer<typeof AnalysisAnswer>;
