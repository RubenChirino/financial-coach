import "server-only";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import {
  generateText,
  type LanguageModel,
  type LanguageModelUsage,
  type ModelMessage,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  stepCountIs,
  streamText,
  type ToolSet,
} from "ai";
import { eq } from "drizzle-orm";
// `ollama-ai-provider` was archived at the AI SDK v4 provider spec
// (LanguageModelV1); `ollama-ai-provider-v2` is the maintained continuation.
// Its major line tracks the provider spec, not the `ai` version, so the two
// must move together: 4.x is built against `@ai-sdk/provider@4`, which is what
// `ai@7` speaks. Downgrading `ai` without downgrading this (or vice versa)
// produces a model object the runtime rejects.
import { createOllama } from "ollama-ai-provider-v2";
import type { z } from "zod";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { env } from "@/lib/env";
import { consumeQuota } from "@/lib/security/rate-limit";
import { consentCovers, type ProviderInfo, resolveProvider } from "./provider";
import type { LlmUsage } from "./usage";

/**
 * The only door to a language model.
 *
 * This module is the only one allowed to import the AI SDK generation
 * functions or a provider SDK (Biome `noRestrictedImports` plus
 * `boundary.test.ts`). Everything else asks `resolveModelForUser` for a handle,
 * which guarantees, for every call:
 *
 *  - **Provider choice** — the user's stored provider/model is used.
 *  - **Consent** — a cloud model is refused with `CloudConsentRequired`
 *    unless the user consented to that exact provider and model
 *    (`users.cloud_llm_consent_*`). Local Ollama needs no consent.
 *  - **Quota** — each purpose has a per-user window and a per-operation call
 *    budget; going over raises `LlmRateLimited`.
 *
 * Redaction is enforced one level up, by the prompt builders: they take
 * `Redacted` (see `@/lib/redact`) for anything bank-derived.
 */

export type LlmPurpose =
  | "chat"
  | "categorize"
  | "csv-mapping"
  | "travel-city"
  | "travel-places"
  | "invest-brief"
  | "invest-research"
  | "invest-explain"
  | "invest-critic"
  | "invest-review"
  | "invest-invoice";

interface PurposePolicy {
  /** Operations allowed per user per window. */
  limit: number;
  windowMs: number;
  /** Model calls one handle may make (one operation). */
  maxCalls: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const POLICY: Record<LlmPurpose, PurposePolicy> = {
  // 20 turns a minute is more than a human sustains; it caps one user's spend
  // and keeps a stolen session from draining a shared free-tier key.
  chat: { limit: 20, windowMs: MINUTE, maxCalls: 1 },
  // One call per import; each carries a few KB of redacted bank text.
  "csv-mapping": { limit: 10, windowMs: 5 * MINUTE, maxCalls: 1 },
  // One operation = one batch from the background loop (≤ 100 rows), sent
  // 25 merchants per call — so at most 4 calls.
  categorize: { limit: 30, windowMs: MINUTE, maxCalls: 4 },
  "travel-city": { limit: 30, windowMs: MINUTE, maxCalls: 1 },
  // One operation = one batch of ≤ 100 places, sent 50 at a time.
  "travel-places": { limit: 30, windowMs: MINUTE, maxCalls: 2 },
  // The four stages of an Investments analysis. A run is one brief, up to five
  // research batches and, per tier, one explanation and one check of it: about
  // 25 calls. The windows fit four such runs an hour.
  // Brief and research: the same question asked three times.
  "invest-brief": { limit: 4, windowMs: HOUR, maxCalls: 3 },
  "invest-research": { limit: 20, windowMs: HOUR, maxCalls: 3 },
  // An explanation plus one repair for code's checks and one for the critic's.
  "invest-explain": { limit: 12, windowMs: HOUR, maxCalls: 3 },
  // A check plus one of the claims that were rewritten.
  "invest-critic": { limit: 12, windowMs: HOUR, maxCalls: 2 },
  // One operation = one batch of up to ten holdings in an Investments review:
  // a call plus one repair for the holdings the first answer missed.
  "invest-review": { limit: 12, windowMs: HOUR, maxCalls: 2 },
  // One operation = one uploaded trade confirmation, read in a single call.
  // Ten in ten minutes covers a person catching up on a stack of them.
  "invest-invoice": { limit: 10, windowMs: 10 * MINUTE, maxCalls: 1 },
};

export class CloudConsentRequired extends Error {
  readonly code = "cloudConsentRequired" as const;
  constructor() {
    super("cloud LLM use needs the user's consent");
    this.name = "CloudConsentRequired";
  }
}

export class LlmRateLimited extends Error {
  readonly code = "rateLimited" as const;
  constructor(readonly retryAfterMs: number) {
    super("LLM quota exceeded");
    this.name = "LlmRateLimited";
  }
}

/**
 * The prompt would not fit the context window the call asked for
 * (`TextCall.numCtx`). Thrown before the call, so it costs nothing from the
 * budget. Not a refusal: the caller can retry with less input.
 */
export class LlmPromptTooLong extends Error {
  readonly code = "promptTooLong" as const;
  constructor(
    readonly estimatedTokens: number,
    readonly limitTokens: number,
  ) {
    super(`prompt of about ${estimatedTokens} tokens is over the ${limitTokens}-token limit`);
    this.name = "LlmPromptTooLong";
  }
}

/**
 * A structured answer that didn't parse or match its schema. `text` is what
 * the model said (capped), so the caller can quote it in a repair request.
 */
export class LlmBadAnswer extends Error {
  readonly code = "badAnswer" as const;
  constructor(readonly text: string | null) {
    super("the model's answer did not match the schema");
    this.name = "LlmBadAnswer";
  }
}

export type LlmRefusalCode = CloudConsentRequired["code"] | LlmRateLimited["code"];

/** The refusal code when `err` is a gateway refusal, else null. */
export function llmRefusalCode(err: unknown): LlmRefusalCode | null {
  if (err instanceof CloudConsentRequired || err instanceof LlmRateLimited) return err.code;
  return null;
}

export interface TextCall {
  instructions?: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  maxRetries?: number;
  /**
   * Context window to ask a local model for (Ollama `num_ctx`). The prompt
   * must fit in `PROMPT_SHARE` of it, leaving room for the answer, or the
   * call throws `LlmPromptTooLong`. Cloud models keep their own window.
   */
  numCtx?: number;
  /** Sampling seed, for the providers that take one (Ollama, OpenAI, Google). */
  seed?: number;
  /** Cuts the call short, retries included. */
  abortSignal?: AbortSignal;
  /** Told what the call used, also when its answer turns out to be unusable. */
  onUsage?: (usage: LlmUsage) => void;
}

/** A file sent beside the prompt: an image or a PDF, held in memory only. */
export interface LlmFile {
  data: Uint8Array;
  /** "application/pdf" or an "image/*" type. */
  mediaType: string;
}

export interface StructuredCall<T> extends TextCall {
  /** The shape of the answer; the provider is asked for JSON matching it. */
  schema: z.ZodType<T>;
  /**
   * Files the model reads along with the prompt. Check `fileInputs` first:
   * not every model reads images or PDFs.
   */
  files?: readonly LlmFile[];
}

export interface StreamCall {
  instructions: string;
  messages: ModelMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
  /** Only for a model that `supportsTools`. */
  tools?: ToolSet;
  /** With tools: model calls in one turn, counting the one after the tool results. */
  maxSteps?: number;
  onEnd?: Parameters<typeof streamText>[0]["onEnd"];
}

/**
 * Purposes that extract or classify: the answer is short and fully specified
 * by the prompt, so the model gets no thinking time. Chat keeps the
 * provider's default.
 */
const EXTRACTION: ReadonlySet<LlmPurpose> = new Set([
  "categorize",
  "csv-mapping",
  "travel-city",
  "travel-places",
  "invest-invoice",
]);

/**
 * How hard a thinking model works on the purposes where judgement is the
 * point: weighing evidence, and checking someone else's claims. The rest keep
 * the provider's default.
 */
const REASONING: Partial<Record<LlmPurpose, "medium" | "high">> = {
  "invest-brief": "high",
  "invest-research": "high",
  "invest-explain": "medium",
  "invest-critic": "high",
};

/**
 * Purposes whose prompt must reach a local model whole. Ollama otherwise
 * cuts an over-long prompt from the front, which drops the system rules
 * first, and shifts the window mid-answer. With `truncate: false` and
 * `shift: false` it answers with an error instead.
 */
const STRICT_CONTEXT: ReadonlySet<LlmPurpose> = new Set([
  "invest-brief",
  "invest-research",
  "invest-explain",
  "invest-critic",
  "invest-review",
]);

/** Share of `numCtx` the prompt may fill; the rest is for the answer. */
export const PROMPT_SHARE = 0.8;
/** A deliberately low characters-per-token ratio: numbers and JSON tokenize densely. */
const CHARS_PER_TOKEN = 3;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * A `fetch` for the Ollama provider that adds `truncate: false, shift: false`
 * to `/api/chat` requests, which `ollama-ai-provider-v2` has no setting for.
 * Every other request passes through untouched.
 */
export function strictContextFetch(base: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    let path = "";
    try {
      path = new URL(url).pathname;
    } catch {
      // Not an absolute URL: leave the request alone.
    }
    if (init?.method !== "POST" || typeof init.body !== "string" || !path.endsWith("/api/chat")) {
      return base(input, init);
    }
    const body = JSON.parse(init.body) as Record<string, unknown>;
    return base(input, {
      ...init,
      body: JSON.stringify({ ...body, truncate: false, shift: false }),
    });
  };
}

/**
 * Tokens added to a call's output cap on Anthropic. Current Claude models
 * think before answering, and that thinking counts toward `max_tokens`; the
 * caps at the call sites size the visible answer, so without headroom a
 * short cap (24 for a city name) would be spent on thinking and the answer
 * would come back empty. Only generated tokens are billed.
 */
export const ANTHROPIC_THINKING_HEADROOM = 2048;
/**
 * The same for the purposes in `REASONING`, which think for much longer. Kept
 * low enough for a whole answer to arrive before an HTTP request times out.
 */
export const ANTHROPIC_REASONING_HEADROOM = 12_000;

interface Sampling {
  maxOutputTokens?: number;
  temperature?: number;
  numCtx?: number;
  seed?: number;
}

/**
 * Settings a provider needs in its own shape.
 *
 * - Ollama's `/api/chat` reads sampling settings only from its `options`
 *   object: `ollama-ai-provider-v2` forwards `maxOutputTokens` and
 *   `temperature` as top-level fields, which Ollama ignores, and warns that
 *   it has no `seed`. So the cap goes in as `num_predict`, and temperature,
 *   `num_ctx` and the seed as options of the same name.
 * - Anthropic: extraction purposes ask for `reasoning: "none"`, which the
 *   provider maps per model (thinking off where the model allows it, else the
 *   lowest effort); `REASONING` purposes ask for an effort. Every explicit cap
 *   gets thinking headroom. It takes no seed.
 * - OpenAI and Google take the seed as the SDK's own setting.
 */
function providerSettings(info: ProviderInfo, purpose: LlmPurpose, s: Sampling) {
  switch (info.provider) {
    case "ollama": {
      const options = {
        ...(s.maxOutputTokens !== undefined && { num_predict: s.maxOutputTokens }),
        ...(s.temperature !== undefined && { temperature: s.temperature }),
        ...(s.numCtx !== undefined && { num_ctx: s.numCtx }),
        ...(s.seed !== undefined && { seed: s.seed }),
      };
      if (Object.keys(options).length === 0) return {};
      return { providerOptions: { ollama: { options } } };
    }
    case "anthropic":
      return {
        ...(EXTRACTION.has(purpose) && { reasoning: "none" as const }),
        ...(REASONING[purpose] && { reasoning: REASONING[purpose] }),
        ...(s.maxOutputTokens !== undefined && {
          maxOutputTokens:
            s.maxOutputTokens +
            (REASONING[purpose] ? ANTHROPIC_REASONING_HEADROOM : ANTHROPIC_THINKING_HEADROOM),
        }),
      };
    case "openai":
    case "google":
      return s.seed === undefined ? {} : { seed: s.seed };
    default:
      return {};
  }
}

/** A text call in the SDK's terms: the gateway-only fields become provider settings. */
function sdkCall(info: ProviderInfo, purpose: LlmPurpose, call: TextCall) {
  const { numCtx, seed, onUsage: _, ...rest } = call;
  return { ...rest, ...providerSettings(info, purpose, { ...rest, numCtx, seed }) };
}

function reportUsage(call: Pick<TextCall, "onUsage">, usage: LanguageModelUsage | undefined) {
  if (!usage) return;
  call.onUsage?.({
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
  });
}

// A non-generic wrapper so the return type is the concrete default overload
// (`ReturnType<typeof streamText>` would be the union of all three).
function startStream(
  model: LanguageModel,
  info: ProviderInfo,
  purpose: LlmPurpose,
  call: StreamCall,
) {
  const { maxSteps, ...rest } = call;
  return streamText({
    model,
    ...rest,
    ...(maxSteps !== undefined && { stopWhen: stepCountIs(maxSteps) }),
    ...providerSettings(info, purpose, call),
  });
}
export type LlmStream = ReturnType<typeof startStream>;

export interface LlmHandle {
  readonly info: ProviderInfo;
  generateText(call: TextCall): Promise<string>;
  /**
   * One call whose answer is parsed and validated against `call.schema` —
   * `generateText` with an `Output.object` spec (the SDK's replacement for
   * the deprecated `generateObject`). Throws when the answer does not match.
   */
  generateStructured<T>(call: StructuredCall<T>): Promise<T>;
  streamText(call: StreamCall): LlmStream;
}

function languageModelFor(info: ProviderInfo, purpose: LlmPurpose): LanguageModel {
  const e = env();
  switch (info.provider) {
    case "anthropic":
      if (!e.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
      return createAnthropic({ apiKey: e.ANTHROPIC_API_KEY })(info.model);
    case "openai":
      if (!e.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
      return createOpenAI({ apiKey: e.OPENAI_API_KEY })(info.model);
    case "google":
      if (!e.GOOGLE_GENERATIVE_AI_API_KEY)
        throw new Error("GOOGLE_GENERATIVE_AI_API_KEY is not set");
      return createGoogleGenerativeAI({ apiKey: e.GOOGLE_GENERATIVE_AI_API_KEY })(info.model);
    case "ollama":
      return createOllama({
        baseURL: `${e.OLLAMA_BASE_URL}/api`,
        ...(STRICT_CONTEXT.has(purpose) && { fetch: strictContextFetch() }),
      })(info.model);
  }
}

interface OllamaTags {
  models?: { name?: string; model?: string; digest?: string }[];
}

/**
 * The digest of the local model behind `info` (from Ollama's `/api/tags`), so
 * a stored analysis says exactly which weights produced it. Null for cloud
 * providers, and when Ollama doesn't answer within a few seconds.
 */
export async function modelDigest(
  info: ProviderInfo,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (info.provider !== "ollama") return null;
  const wanted = info.model.includes(":") ? [info.model] : [info.model, `${info.model}:latest`];
  try {
    const res = await fetchImpl(`${env().OLLAMA_BASE_URL}/api/tags`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return null;
    const tags = (await res.json()) as OllamaTags;
    const found = tags.models?.find(
      (m) => wanted.includes(m.name ?? "") || wanted.includes(m.model ?? ""),
    );
    return typeof found?.digest === "string" && /^[0-9a-f]{12,128}$/i.test(found.digest)
      ? found.digest
      : null;
  } catch {
    return null;
  }
}

/**
 * A file's bytes as the provider takes them. `ollama-ai-provider-v2` 4.1
 * unwraps the SDK's file data and then reads it as if it were still wrapped,
 * which throws on raw bytes; a base64 string goes through untouched. The
 * other providers take the bytes as they are.
 */
export function fileData(info: ProviderInfo, file: LlmFile): Uint8Array | string {
  return info.provider === "ollama" ? Buffer.from(file.data).toString("base64") : file.data;
}

/** Which kinds of file a model reads, besides text. */
export interface FileInputs {
  image: boolean;
  pdf: boolean;
}

/** Ollama model families that read images, for servers that don't report capabilities. */
const OLLAMA_VISION_RE =
  /llava|vision|minicpm-v|moondream|gemma3|qwen2\.5-?vl|qwen3-vl|llama4|mistral-small3\.[12]|granite3\.2-vision/i;

/**
 * Whether the model behind `info` reads images and PDFs. Cloud models are
 * judged by name: every current Claude and Gemini model reads both; on
 * OpenAI the GPT-4o and later families read both, GPT-4 Turbo images only,
 * and GPT-3.5 neither. A local model is asked (Ollama's `/api/show`
 * capabilities, then its family name); Ollama never takes a PDF.
 */
export async function fileInputs(
  info: ProviderInfo,
  fetchImpl: typeof fetch = fetch,
): Promise<FileInputs> {
  const model = info.model.toLowerCase();
  switch (info.provider) {
    case "anthropic":
    case "google":
      return { image: true, pdf: true };
    case "openai": {
      const current = /^(gpt-4o|gpt-4\.1|gpt-5|o1(?!-mini)|o3(?!-mini)|o4)/.test(model);
      return { image: current || model.startsWith("gpt-4-turbo"), pdf: current };
    }
    case "ollama":
      return { image: await ollamaReadsImages(info.model, fetchImpl), pdf: false };
  }
}

async function ollamaReadsImages(model: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`${env().OLLAMA_BASE_URL}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(3_000),
    });
    if (res.ok) {
      const body = (await res.json()) as { capabilities?: unknown };
      if (Array.isArray(body.capabilities)) return body.capabilities.includes("vision");
    }
  } catch {
    // An older or unreachable server: fall back to the family name.
  }
  return OLLAMA_VISION_RE.test(model);
}

/**
 * The model `userId` has chosen. Says which, and no more: it checks no consent,
 * uses no quota and can't be called, so a caller can plan around it first.
 */
export async function modelInfoForUser(userId: number): Promise<ProviderInfo> {
  const [user] = await db
    .select({ provider: users.llmProvider, model: users.llmModel })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new Error("user not found");
  return resolveProvider(user);
}

/**
 * The model `userId` has chosen and may use right now. For work that holds a
 * handle for minutes: asked before each call, so nothing more goes to a
 * provider the user has left or whose consent they took back. Uses no quota.
 *
 * @throws CloudConsentRequired when the provider is not local and the user has
 *   not consented to this provider and model.
 */
export async function allowedModelForUser(userId: number): Promise<ProviderInfo> {
  return consentedTarget(await modelChoice(userId));
}

/**
 * `llm`, asking again before every structured send after the first whether
 * `userId` may still use its cloud model (`allowedModel`, the gateway's own
 * check by default). A revoke or a model change in Settings then stops a
 * handle that sends several times: a repair, a retry with a smaller prompt,
 * the next group of a batch. The handle was checked when it was resolved; a
 * local model needs no consent and is returned as it is.
 *
 * @throws CloudConsentRequired from `generateStructured` when the consent no
 *   longer covers the handle's provider and model.
 */
export function recheckEachSend(
  llm: LlmHandle,
  userId: number,
  allowedModel: (userId: number) => Promise<ProviderInfo> = allowedModelForUser,
): LlmHandle {
  if (llm.info.isLocal) return llm;
  let sent = false;
  return {
    info: llm.info,
    generateText: (call) => llm.generateText(call),
    streamText: (call) => llm.streamText(call),
    generateStructured: async (call) => {
      if (sent) {
        const now = await allowedModel(userId);
        if (now.provider !== llm.info.provider || now.model !== llm.info.model) {
          throw new CloudConsentRequired();
        }
      }
      sent = true;
      return llm.generateStructured(call);
    },
  };
}

async function modelChoice(userId: number) {
  const [user] = await db
    .select({
      llmProvider: users.llmProvider,
      llmModel: users.llmModel,
      cloudLlmConsentAt: users.cloudLlmConsentAt,
      cloudLlmConsentProvider: users.cloudLlmConsentProvider,
      cloudLlmConsentModel: users.cloudLlmConsentModel,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new Error("user not found");
  return user;
}

/**
 * The target `user`'s choice resolves to, checked against the one they
 * consented to: a consent for another provider or model (given before a
 * Settings change, say) does not cover this one.
 *
 * @throws CloudConsentRequired when the target is a cloud model the user has
 *   not consented to.
 */
function consentedTarget(user: Awaited<ReturnType<typeof modelChoice>>): ProviderInfo {
  const info = resolveProvider({ provider: user.llmProvider, model: user.llmModel });
  if (!info.isLocal && !consentCovers(user, info)) throw new CloudConsentRequired();
  return info;
}

/**
 * Resolve the model `userId` may use for `purpose`.
 *
 * Order matters: consent is checked before the quota, so a refused call does
 * not use up the window, and both run before any model is built.
 *
 * @throws CloudConsentRequired when the provider is not local and the user has
 *   not consented to this provider and model.
 * @throws LlmRateLimited when the purpose's window is used up.
 */
export async function resolveModelForUser(userId: number, purpose: LlmPurpose): Promise<LlmHandle> {
  const info = consentedTarget(await modelChoice(userId));

  const policy = POLICY[purpose];
  const quota = consumeQuota(`llm:${purpose}:${userId}`, policy.limit, policy.windowMs);
  if (!quota.allowed) throw new LlmRateLimited(quota.resetInMs);

  const model = languageModelFor(info, purpose);

  let calls = 0;
  const spend = () => {
    calls += 1;
    if (calls > policy.maxCalls) throw new LlmRateLimited(0);
  };
  // Before `spend`, so a prompt that can't fit costs nothing from the budget.
  const checkFits = (call: TextCall) => {
    if (info.provider !== "ollama" || call.numCtx === undefined) return;
    const estimated = estimateTokens(`${call.instructions ?? ""}${call.prompt}`);
    const limit = Math.floor(call.numCtx * PROMPT_SHARE);
    if (estimated > limit) throw new LlmPromptTooLong(estimated, limit);
  };

  return {
    info,
    async generateText(call) {
      checkFits(call);
      spend();
      const { text, usage } = await generateText({ model, ...sdkCall(info, purpose, call) });
      reportUsage(call, usage);
      return text;
    },
    async generateStructured<T>({ schema, files, ...call }: StructuredCall<T>): Promise<T> {
      checkFits(call);
      spend();
      const { prompt, ...settings } = sdkCall(info, purpose, call);
      // With files, the prompt and the files travel as one user message.
      const input =
        files && files.length > 0
          ? {
              messages: [
                {
                  role: "user" as const,
                  content: [
                    { type: "text" as const, text: prompt },
                    ...files.map((f) => ({
                      type: "file" as const,
                      data: fileData(info, f),
                      mediaType: f.mediaType,
                    })),
                  ],
                },
              ],
            }
          : { prompt };
      try {
        const result = await generateText({
          model,
          ...settings,
          ...input,
          output: Output.object({ schema }),
        });
        reportUsage(call, result.usage);
        return result.output as T;
      } catch (err) {
        if (NoObjectGeneratedError.isInstance(err)) {
          reportUsage(call, err.usage);
          throw new LlmBadAnswer(err.text ? err.text.slice(0, 4_000) : null);
        }
        if (NoOutputGeneratedError.isInstance(err)) throw new LlmBadAnswer(null);
        throw err;
      }
    },
    streamText(call) {
      spend();
      return startStream(model, info, purpose, call);
    },
  };
}
