import "server-only";

import { type CloudConsent, consentCovers, type LlmProvider, resolveProvider } from "./provider";

/**
 * Where a person's cloud-AI permission stands for the model the app would use
 * for them now (their saved choice, as `resolveProvider` resolves it):
 *
 * - `local`: it runs on this machine (Ollama), so no permission is involved.
 * - `allowed`: their consent covers exactly this provider and model.
 * - `needed`: a cloud model without a consent for it. A consent given for
 *   another model counts as none, as it does at the gateway.
 */
export type CloudConsentState =
  | { kind: "local"; provider: LlmProvider; model: string }
  | { kind: "allowed"; provider: LlmProvider; model: string; since: Date }
  | { kind: "needed"; provider: LlmProvider; model: string };

export interface ConsentRow extends CloudConsent {
  llmProvider: string | null;
  llmModel: string | null;
}

export function cloudConsentState(row: ConsentRow | null | undefined): CloudConsentState {
  const target = resolveProvider(
    row ? { provider: row.llmProvider, model: row.llmModel } : undefined,
  );
  const { provider, model } = target;
  if (target.isLocal) return { kind: "local", provider, model };
  if (row?.cloudLlmConsentAt && consentCovers(row, target)) {
    return { kind: "allowed", provider, model, since: row.cloudLlmConsentAt };
  }
  return { kind: "needed", provider, model };
}
