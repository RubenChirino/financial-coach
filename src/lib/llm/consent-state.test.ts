import { beforeEach, describe, expect, it, vi } from "vitest";

const testEnv = vi.hoisted(() => ({
  AUTH_MODE: "local" as "local" | "oauth",
  LLM_PROVIDER: "ollama",
  OLLAMA_MODEL: "llama-test",
  ANTHROPIC_API_KEY: "test-key" as string | undefined,
  ANTHROPIC_MODEL: "claude-test",
  OPENAI_API_KEY: undefined as string | undefined,
  OPENAI_MODEL: "gpt-test",
  GOOGLE_GENERATIVE_AI_API_KEY: undefined as string | undefined,
  GOOGLE_MODEL: "gemini-test",
}));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

const { cloudConsentState } = await import("./consent-state");

const AT = new Date("2026-12-01T10:00:00Z");
const none = { cloudLlmConsentAt: null, cloudLlmConsentProvider: null, cloudLlmConsentModel: null };

beforeEach(() => {
  testEnv.AUTH_MODE = "local";
  testEnv.ANTHROPIC_API_KEY = "test-key";
});

describe("cloudConsentState", () => {
  it("needs no permission for a local model", () => {
    expect(cloudConsentState({ llmProvider: "ollama", llmModel: "qwen-test", ...none })).toEqual({
      kind: "local",
      provider: "ollama",
      model: "qwen-test",
    });
  });

  it("is allowed, since the grant, when the consent names exactly this model", () => {
    expect(
      cloudConsentState({
        llmProvider: "anthropic",
        llmModel: "claude-opus-5-5",
        cloudLlmConsentAt: AT,
        cloudLlmConsentProvider: "anthropic",
        cloudLlmConsentModel: "claude-opus-5-5",
      }),
    ).toEqual({ kind: "allowed", provider: "anthropic", model: "claude-opus-5-5", since: AT });
  });

  it("is needed with no consent, or with one for another model", () => {
    const prefs = { llmProvider: "anthropic", llmModel: "claude-opus-5-5" };
    expect(cloudConsentState({ ...prefs, ...none })).toMatchObject({ kind: "needed" });
    expect(
      cloudConsentState({
        ...prefs,
        cloudLlmConsentAt: AT,
        cloudLlmConsentProvider: "anthropic",
        cloudLlmConsentModel: "claude-haiku-5-5",
      }),
    ).toEqual({ kind: "needed", provider: "anthropic", model: "claude-opus-5-5" });
  });

  it("names the model the app would really use, not the saved one it can't", () => {
    // No Anthropic key: the saved choice falls back to the env default.
    testEnv.ANTHROPIC_API_KEY = undefined;
    expect(
      cloudConsentState({ llmProvider: "anthropic", llmModel: "claude-opus-5-5", ...none }),
    ).toEqual({ kind: "local", provider: "ollama", model: "llama-test" });
  });
});
