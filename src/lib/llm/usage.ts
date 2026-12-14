import type { ProviderInfo } from "./provider";

/**
 * What model calls used, and roughly what they cost. Pure.
 *
 * Prices are Anthropic's public list prices per million tokens (November
 * 2026). The estimate counts cached input at the full price, so it errs
 * high. Other cloud providers have no price here: their usage is recorded in
 * tokens and the cost stays unknown rather than guessed.
 */

export interface LlmUsage {
  inputTokens: number;
  /** Thinking included: it is billed as output. */
  outputTokens: number;
}

const USD_PER_MILLION: Readonly<Record<string, { input: number; output: number }>> = {
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

/** Estimated cost in US dollars: 0 on a local model, null when the price isn't known. */
export function costUsd(
  info: Pick<ProviderInfo, "model" | "isLocal">,
  usage: LlmUsage,
): number | null {
  if (info.isLocal) return 0;
  const price = USD_PER_MILLION[info.model];
  if (!price) return null;
  return (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
}
