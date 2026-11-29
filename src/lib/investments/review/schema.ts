import { z } from "zod";

/**
 * The shape the model answers a review in. Permissive on purpose, like the
 * analysis answer: an unknown symbol or action must not fail parsing, since
 * validation resolves what it can and asks for a repair in plain words.
 */
export const ReviewAnswer = z.object({
  decisions: z.array(
    z.object({
      symbol: z.string(),
      /** hold, consider_close or close. */
      action: z.string(),
      reason: z.string(),
      /** What would change the decision. */
      counterpoint: z.string(),
      /** Stat keys from the holding's lines ("ret1y"). */
      stats: z.array(z.string()),
      /** Headline ids ("N3"). */
      sources: z.array(z.string()),
    }),
  ),
});
export type ReviewAnswer = z.infer<typeof ReviewAnswer>;
