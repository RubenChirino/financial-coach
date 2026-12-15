import { tool } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createTestDb } from "@/test/db-fixture";

/**
 * End-to-end checks for the gateway's three guarantees, with every provider
 * SDK replaced by a mock model that records the exact prompt it receives:
 *
 *  - Redaction: for every feature that calls a model (categorize, CSV mapping,
 *    travel city, travel places, chat), bank text seeded with an IBAN, card,
 *    email, phone and DNI/NIE never reaches the model.
 *  - Provider choice: the user's stored provider and model are the ones called.
 *  - Consent: a cloud provider without consent is refused before any call;
 *    categorization still applies rules and keywords and reports why it
 *    skipped the LLM.
 */

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const testEnv = vi.hoisted(() => ({
  AUTH_MODE: "local" as "local" | "oauth",
  LLM_PROVIDER: "ollama",
  OLLAMA_BASE_URL: "http://127.0.0.1:11434",
  OLLAMA_MODEL: "llama-test",
  ANTHROPIC_API_KEY: "test-key",
  ANTHROPIC_MODEL: "claude-test",
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "gpt-test",
  GOOGLE_GENERATIVE_AI_API_KEY: "test-key",
  GOOGLE_MODEL: "gemini-test",
}));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

interface Captured {
  provider: string;
  modelId: string;
  text: string;
  maxOutputTokens?: number;
  providerOptions?: unknown;
  reasoning?: string;
  seed?: number;
  temperature?: number;
  /** Media types of the file parts the model received. */
  files?: string[];
}
const captured: Captured[] = [];
/** What the mock model answers, given the prompt text it received. */
let reply: (prompt: string) => string = () => "";
/** Streamed steps to answer with, one per model call, before the default "ok". */
let toolCalls: { toolName: string; input: object }[] = [];

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

type ModelPrompt = Parameters<MockLanguageModelV4["doGenerate"]>[0]["prompt"];

function promptText(prompt: ModelPrompt): string {
  return prompt
    .flatMap((m) =>
      typeof m.content === "string"
        ? [m.content]
        : m.content.flatMap((p) => (p.type === "text" ? [p.text] : [])),
    )
    .join("\n");
}

function promptFiles(prompt: ModelPrompt): string[] {
  return prompt.flatMap((m) =>
    typeof m.content === "string"
      ? []
      : m.content.flatMap((p) => (p.type === "file" ? [p.mediaType] : [])),
  );
}

function mockModel(provider: string, modelId: string) {
  return new MockLanguageModelV4({
    provider,
    modelId,
    doGenerate: async ({
      prompt,
      maxOutputTokens,
      providerOptions,
      reasoning,
      seed,
      temperature,
    }) => {
      const text = promptText(prompt);
      const files = promptFiles(prompt);
      captured.push({
        provider,
        modelId,
        text,
        ...(files.length > 0 && { files }),
        maxOutputTokens,
        providerOptions,
        reasoning,
        seed,
        temperature,
      });
      return {
        content: [{ type: "text", text: reply(text) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: USAGE,
        warnings: [],
      };
    },
    doStream: async ({ prompt, maxOutputTokens, providerOptions, reasoning }) => {
      captured.push({
        provider,
        modelId,
        text: promptText(prompt),
        maxOutputTokens,
        providerOptions,
        reasoning,
      });
      const call = toolCalls.shift();
      if (call) {
        return {
          stream: convertArrayToReadableStream([
            { type: "stream-start", warnings: [] },
            {
              type: "tool-call",
              toolCallId: `call-${captured.length}`,
              toolName: call.toolName,
              input: JSON.stringify(call.input),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: USAGE,
            },
          ]),
        };
      }
      return {
        stream: convertArrayToReadableStream([
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "ok" },
          { type: "text-end", id: "t" },
          { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: USAGE },
        ]),
      };
    },
  });
}

vi.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: () => (id: string) => mockModel("anthropic", id),
}));
vi.mock("@ai-sdk/openai", () => ({ createOpenAI: () => (id: string) => mockModel("openai", id) }));
vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: () => (id: string) => mockModel("google", id),
}));
/** Options each Ollama provider was built with. */
const ollamaOptions: { fetch?: unknown }[] = [];
vi.mock("ollama-ai-provider-v2", () => ({
  createOllama: (options: { fetch?: unknown }) => {
    ollamaOptions.push(options);
    return (id: string) => mockModel("ollama", id);
  },
}));

const schema = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const eqUser = (userId: number) => eq(schema.transactions.userId, userId);
const eqRuleUser = (userId: number) => eq(schema.categoryRules.userId, userId);
const {
  allowedModelForUser,
  ANTHROPIC_REASONING_HEADROOM,
  ANTHROPIC_THINKING_HEADROOM,
  CloudConsentRequired,
  fileData,
  fileInputs,
  LlmBadAnswer,
  LlmPromptTooLong,
  LlmRateLimited,
  modelDigest,
  recheckEachSend,
  resolveModelForUser,
  strictContextFetch,
} = await import("./gateway");
const { supportsTools } = await import("./provider");
const { categorizePendingBatch } = await import("@/lib/categorize");
const { parseCsvWithAi } = await import("@/lib/import/ai-mapper");
const { generateCity } = await import("@/lib/travels/city");
const { resolveCitiesWithAi } = await import("@/lib/travels/locations");
const { cityKey } = await import("@/lib/travels/parse-location");
const { buildAdvisorContext } = await import("@/lib/advisor/context");
const { buildSystemPrompt } = await import("@/lib/advisor/prompt");
const { readInvoice } = await import("@/lib/investments/invoice/read");
const { jsPDF } = await import("jspdf");

/** A complete answer for an invoice read: the gateway checks it against the schema. */
const INVOICE_ANSWER = JSON.stringify({
  isTradeConfirmation: true,
  side: "buy",
  instrumentName: "NVIDIA",
  isin: "US67066G1040",
  ticker: "NVDA",
  exchange: null,
  tradeDate: "2026-11-27",
  tradeTime: "15:32",
  timeZone: null,
  units: 10,
  price: 182.35,
  priceCurrency: "USD",
  grossAmount: 1715.43,
  grossCurrency: "EUR",
  fees: 1,
  feesCurrency: "EUR",
  totalAmount: null,
  totalCurrency: null,
  fxRate: null,
  fxFrom: null,
  fxTo: null,
  broker: null,
});

/** One string per identifier type; each feature is fed every one of them. */
const PII = [
  "ES76 0049 1500 0512 3456 7892",
  "ES9121000418450200051332",
  "es76 0049 1500 0512 3456 7892",
  "4111 1111 1111 1111",
  "5500-0000-0000-0004",
  "maria.garcia@example.com",
  "+34 612 345 678",
  "612345678",
  "12345678Z",
  "X1234567L",
];
/** Marker that must survive redaction — proves the data reached the prompt. */
const MARKER = "ZQX";

const squash = (s: string) => s.replace(/[\s-]/g, "").toLowerCase();

function expectNoPii(text: string) {
  expect(text).toContain(MARKER);
  for (const pii of PII) {
    expect(text).not.toContain(pii);
    expect(squash(text)).not.toContain(squash(pii));
  }
}

const USERS = {
  cloudConsented: 1,
  cloudNoConsent: 2,
  local: 3,
  openai: 4,
  quota: 5,
  budget: 6,
  batch: 7,
  down: 8,
  investQuota: 9,
  reviewQuota: 10,
  revoked: 11,
};

let accountByUser: Record<number, number> = {};
let txSeq = 0;

async function addTx(userId: number, merchantName: string, rawDescription = merchantName) {
  txSeq++;
  await fixture.db.insert(schema.transactions).values({
    userId,
    accountId: accountByUser[userId]!,
    externalId: `tx-${txSeq}`,
    bookingDate: new Date(),
    amountCents: -1_000 - txSeq,
    merchantName,
    rawDescription,
  });
}

beforeAll(async () => {
  const d = fixture.db;
  const consent = new Date();
  await d.insert(schema.users).values([
    {
      id: USERS.cloudConsented,
      encryptionSalt: "1",
      llmProvider: "anthropic",
      // Consent names the target it covers: the stored (column default) model.
      cloudLlmConsentAt: consent,
      cloudLlmConsentProvider: "anthropic",
      cloudLlmConsentModel: "qwen2.5:14b-instruct-q4_K_M",
    },
    { id: USERS.cloudNoConsent, encryptionSalt: "2", llmProvider: "anthropic" },
    { id: USERS.local, encryptionSalt: "3", llmProvider: "ollama" },
    {
      id: USERS.openai,
      encryptionSalt: "4",
      llmProvider: "openai",
      llmModel: "gpt-4o-mini",
      cloudLlmConsentAt: consent,
      cloudLlmConsentProvider: "openai",
      cloudLlmConsentModel: "gpt-4o-mini",
    },
    { id: USERS.quota, encryptionSalt: "5", llmProvider: "ollama" },
    { id: USERS.budget, encryptionSalt: "6", llmProvider: "ollama" },
    { id: USERS.batch, encryptionSalt: "7", llmProvider: "ollama" },
    { id: USERS.down, encryptionSalt: "8", llmProvider: "ollama" },
    { id: USERS.investQuota, encryptionSalt: "9", llmProvider: "ollama" },
    { id: USERS.reviewQuota, encryptionSalt: "10", llmProvider: "ollama" },
    {
      id: USERS.revoked,
      encryptionSalt: "11",
      llmProvider: "anthropic",
      llmModel: "claude-test",
      cloudLlmConsentAt: consent,
      cloudLlmConsentProvider: "anthropic",
      cloudLlmConsentModel: "claude-test",
    },
  ]);
  await d.insert(schema.categories).values([
    { slug: "groceries", nameEs: "Súper", nameEn: "Groceries", icon: "x", color: "#000" },
    { slug: "other", nameEs: "Otros", nameEn: "Other", icon: "x", color: "#111" },
  ]);
  const [inst] = await d
    .insert(schema.institutions)
    .values({ providerInstitutionId: "DEMO", name: "Demo", country: "ES" })
    .returning();
  accountByUser = {};
  for (const userId of Object.values(USERS)) {
    const [req] = await d
      .insert(schema.requisitions)
      .values({
        userId,
        institutionId: inst!.id,
        provider: "demo",
        providerRequisitionId: `enc-${userId}`,
        status: "linked",
        reference: `r-${userId}`,
      })
      .returning();
    const [acc] = await d
      .insert(schema.accounts)
      .values({ userId, requisitionId: req!.id, providerAccountId: "enc", name: "A" })
      .returning();
    accountByUser[userId] = acc!.id;
  }
});

/** A categorize reply answering every numbered item in the prompt. */
function answerAll(categorySlug: string, confidence: number) {
  return (prompt: string) => {
    const ids = [...prompt.matchAll(/^(\d+)\. merchant:/gm)].map((m) => Number(m[1]));
    return JSON.stringify({ results: ids.map((id) => ({ id, categorySlug, confidence })) });
  };
}

beforeEach(() => {
  captured.length = 0;
  reply = () => "";
  toolCalls = [];
  testEnv.AUTH_MODE = "local";
});

describe("gateway redaction — every feature that calls a model", () => {
  it("categorize", async () => {
    for (const pii of PII)
      await addTx(USERS.cloudConsented, `${MARKER} STORE ${pii}`, `PAGO ${pii}`);
    reply = answerAll("groceries", 0.9);

    const res = await categorizePendingBatch({ userId: USERS.cloudConsented, limit: 100 });

    // Every row answered, from one call: the rows are grouped by merchant.
    expect(res.llmMatched).toBe(PII.length);
    expect(captured).toHaveLength(1);
    for (const c of captured) expectNoPii(c.text);
  });

  it("CSV mapping", async () => {
    const csv = [
      "Fecha;Concepto;Importe",
      ...PII.map((pii, i) => `0${(i % 9) + 1}/03/2026;${MARKER} ${pii};-${i + 1},50`),
    ].join("\n");
    reply = () =>
      JSON.stringify({
        delimiter: ";",
        headerLineIndex: 0,
        dateColumn: 0,
        dateFormat: "DD/MM/YYYY",
        amountMode: "single",
        amountColumn: 2,
        debitColumn: null,
        creditColumn: null,
        amountSign: "negative-out",
        decimalSeparator: ",",
        thousandsSeparator: "none",
        currencyColumn: -1,
        defaultCurrency: "EUR",
        merchantColumn: -1,
        descriptionColumn: 1,
        notes: "test",
      });

    const llm = await resolveModelForUser(USERS.cloudConsented, "csv-mapping");
    const res = await parseCsvWithAi(llm, csv);

    expect(res.rows).toHaveLength(PII.length);
    expect(captured).toHaveLength(1);
    expectNoPii(captured[0]!.text);
  });

  it("travel city", async () => {
    reply = () => "Lisbon";
    const llm = await resolveModelForUser(USERS.cloudConsented, "travel-city");
    const city = await generateCity({
      llm,
      country: "Portugal",
      currency: "EUR",
      merchantNames: PII.map((pii) => `${MARKER} ${pii}`),
    });

    expect(city).toBe("Lisbon");
    expect(captured).toHaveLength(1);
    expectNoPii(captured[0]!.text);
  });

  it("travel places — and answers keyed by the redacted name map back to the original", async () => {
    const places = ["Lisboa", ...PII.map((pii) => `${MARKER} ${pii}`)];
    // Answer the way a model does: naming exactly the strings it was sent.
    reply = (prompt) => {
      const sent = JSON.parse(prompt.slice(prompt.indexOf("Items:") + 6)) as string[];
      return JSON.stringify({
        places: sent.map((name) => ({ name, country: "PT", region: null })),
      });
    };
    const llm = await resolveModelForUser(USERS.cloudConsented, "travel-places");
    const result = await resolveCitiesWithAi(llm, places, "ES");

    expect(captured).toHaveLength(1);
    expectNoPii(captured[0]!.text);
    for (const place of places) expect(result.get(cityKey(place))?.countryCode).toBe("PT");
  });

  it("invoice — a text PDF goes as masked text, never as the file", async () => {
    const doc = new jsPDF();
    [`${MARKER} WERTPAPIERABRECHNUNG KAUF US67066G1040`, ...PII].forEach((line, i) => {
      doc.text(line, 15, 20 + i * 8);
    });
    reply = () => INVOICE_ANSWER;

    const out = await readInvoice(new Uint8Array(doc.output("arraybuffer")), {
      resolveModel: () => resolveModelForUser(USERS.cloudConsented, "invest-invoice"),
    });

    expect(out.via).toBe("text");
    expect(captured).toHaveLength(1);
    expect(captured[0]?.files).toBeUndefined();
    expectNoPii(captured[0]?.text ?? "");
    expect(captured[0]?.text).toContain("US67066G1040");
  });

  it("chat — the system prompt built from the user's data", async () => {
    await addTx(USERS.local, `${MARKER} ${PII.join(" / ")}`);
    await fixture.db.insert(schema.recurringSubscriptions).values({
      userId: USERS.local,
      merchantName: `${MARKER} SUB ${PII.join(" / ")}`,
      averageAmountCents: 1_299,
      frequencyDays: 30,
      lastSeenAt: new Date(),
      isActive: true,
    });
    const ctx = await buildAdvisorContext({ userId: USERS.local });
    const llm = await resolveModelForUser(USERS.local, "chat");

    const result = llm.streamText({
      instructions: buildSystemPrompt("en", ctx),
      messages: [{ role: "user", content: "How am I doing?" }],
    });
    expect(await result.text).toBe("ok");

    expect(captured).toHaveLength(1);
    expectNoPii(captured[0]!.text);
    expect(captured[0]!.text).toContain(`${MARKER} SUB`);
  });
});

describe("gateway provider choice and consent", () => {
  it("uses the user's stored provider and model", async () => {
    await addTx(USERS.openai, `${MARKER} UNKNOWN SHOP`);
    reply = answerAll("groceries", 0.9);

    await categorizePendingBatch({ userId: USERS.openai });

    expect(captured.map(({ provider, modelId }) => ({ provider, modelId }))).toEqual([
      { provider: "openai", modelId: "gpt-4o-mini" },
    ]);
  });

  it("refuses a cloud provider without consent, before any model call", async () => {
    await expect(resolveModelForUser(USERS.cloudNoConsent, "chat")).rejects.toBeInstanceOf(
      CloudConsentRequired,
    );
    expect(captured).toHaveLength(0);
  });

  it("says which model may be used now, without using up any quota", async () => {
    await expect(allowedModelForUser(USERS.cloudNoConsent)).rejects.toBeInstanceOf(
      CloudConsentRequired,
    );
    const { info } = await resolveModelForUser(USERS.local, "chat");
    for (let i = 0; i < 30; i++) expect(await allowedModelForUser(USERS.local)).toEqual(info);
    await expect(resolveModelForUser(USERS.local, "chat")).resolves.toBeDefined();
  });

  it("categorization without consent still applies keywords and reports why it skipped the LLM", async () => {
    await addTx(USERS.cloudNoConsent, "MERCADONA MADRID");
    await addTx(USERS.cloudNoConsent, `${MARKER} UNKNOWN SHOP`);

    const res = await categorizePendingBatch({ userId: USERS.cloudNoConsent });

    expect(res).toMatchObject({
      processed: 2,
      keywordMatched: 1,
      llmMatched: 0,
      errors: 0,
      skipped: 1,
      llmSkipped: "cloudConsentRequired",
    });
    expect(captured).toHaveLength(0);
  });

  it("a local provider needs no consent", async () => {
    const llm = await resolveModelForUser(USERS.local, "travel-city");
    expect(llm.info).toMatchObject({ provider: "ollama", isLocal: true });
  });

  it("hosted mode ignores an Ollama preference, and the cloud fallback needs consent", async () => {
    testEnv.AUTH_MODE = "oauth";
    await expect(resolveModelForUser(USERS.local, "chat")).rejects.toBeInstanceOf(
      CloudConsentRequired,
    );
  });

  it("a refused call does not use up the quota", async () => {
    for (let i = 0; i < 15; i++) {
      await expect(resolveModelForUser(USERS.cloudNoConsent, "csv-mapping")).rejects.toBeInstanceOf(
        CloudConsentRequired,
      );
    }
  });
});

describe("gateway quotas", () => {
  it("enforces the per-purpose window", async () => {
    for (let i = 0; i < 10; i++) await resolveModelForUser(USERS.quota, "csv-mapping");
    await expect(resolveModelForUser(USERS.quota, "csv-mapping")).rejects.toBeInstanceOf(
      LlmRateLimited,
    );
    // Other purposes have their own window.
    await expect(resolveModelForUser(USERS.quota, "travel-city")).resolves.toBeDefined();
  });

  it("enforces the per-operation call budget", async () => {
    reply = () => "Lisbon";
    const llm = await resolveModelForUser(USERS.budget, "travel-city");
    await llm.generateText({ prompt: "one" });
    await expect(llm.generateText({ prompt: "two" })).rejects.toBeInstanceOf(LlmRateLimited);
    expect(captured).toHaveLength(1);
  });
});

describe("gateway output cap", () => {
  it("reaches Ollama as num_predict, which is the only limit it reads", async () => {
    reply = () => "Lisbon";
    const local = await resolveModelForUser(USERS.local, "travel-city");
    await local.generateText({ prompt: "one", maxOutputTokens: 24 });
    await (await resolveModelForUser(USERS.local, "chat"))
      .streamText({
        instructions: "s",
        messages: [{ role: "user", content: "hi" }],
        maxOutputTokens: 1500,
      })
      .consumeStream();
    const cloud = await resolveModelForUser(USERS.openai, "travel-city");
    await cloud.generateText({ prompt: "two", maxOutputTokens: 24 });

    expect(captured.map((c) => [c.provider, c.maxOutputTokens, c.providerOptions])).toEqual([
      ["ollama", 24, { ollama: { options: { num_predict: 24 } } }],
      ["ollama", 1500, { ollama: { options: { num_predict: 1500 } } }],
      ["openai", 24, undefined],
    ]);
  });
  it("on Anthropic, adds thinking headroom to every cap and turns thinking off for extraction", async () => {
    reply = () => "Lisbon";
    const city = await resolveModelForUser(USERS.cloudConsented, "travel-city");
    await city.generateText({ prompt: "one", maxOutputTokens: 24 });
    await (await resolveModelForUser(USERS.cloudConsented, "chat"))
      .streamText({
        instructions: "s",
        messages: [{ role: "user", content: "hi" }],
        maxOutputTokens: 1500,
      })
      .consumeStream();
    reply = () => JSON.stringify({ results: [] });
    const categorize = await resolveModelForUser(USERS.cloudConsented, "categorize");
    await categorize.generateStructured({
      prompt: "two",
      schema: z.object({ results: z.array(z.never()) }),
    });

    expect(captured.map((c) => [c.provider, c.maxOutputTokens, c.reasoning])).toEqual([
      ["anthropic", 24 + ANTHROPIC_THINKING_HEADROOM, "none"],
      // Chat keeps the provider's default thinking.
      ["anthropic", 1500 + ANTHROPIC_THINKING_HEADROOM, undefined],
      // No cap set: the provider's own limit applies.
      ["anthropic", undefined, "none"],
    ]);
  });
});

describe("gateway tools", () => {
  it("runs the tool and answers after it, within the step limit", async () => {
    const shown: unknown[] = [];
    const tools = {
      show: tool({
        inputSchema: z.object({ kind: z.string() }),
        execute: async (input) => {
          shown.push(input);
          return { ok: true };
        },
      }),
    };
    const chat = await resolveModelForUser(USERS.local, "chat");
    toolCalls = [{ toolName: "show", input: { kind: "a" } }];
    const result = chat.streamText({
      instructions: "s",
      messages: [{ role: "user", content: "hi" }],
      tools,
      maxSteps: 3,
    });
    expect(await result.text).toBe("ok");
    expect(shown).toEqual([{ kind: "a" }]);
    expect(captured).toHaveLength(2);

    // A model that keeps calling the tool stops at the limit.
    captured.length = 0;
    toolCalls = Array.from({ length: 5 }, () => ({ toolName: "show", input: { kind: "b" } }));
    await (await resolveModelForUser(USERS.local, "chat"))
      .streamText({
        instructions: "s",
        messages: [{ role: "user", content: "hi" }],
        tools,
        maxSteps: 3,
      })
      .consumeStream();
    expect(captured).toHaveLength(3);
  });

  it("offers tools to every cloud model and to local families that call them", () => {
    expect(
      supportsTools({ provider: "anthropic", model: "claude-haiku-5-5", isLocal: false }),
    ).toBe(true);
    expect(
      supportsTools({ provider: "ollama", model: "qwen2.5:14b-instruct-q4_K_M", isLocal: true }),
    ).toBe(true);
    expect(supportsTools({ provider: "ollama", model: "llama3.1:8b", isLocal: true })).toBe(true);
    expect(supportsTools({ provider: "ollama", model: "llama3.2-vision:11b", isLocal: true })).toBe(
      false,
    );
    // A custom tag of a tool-capable model keeps its tools, "vision" or not.
    expect(supportsTools({ provider: "ollama", model: "qwen3-vl:8b-vision", isLocal: true })).toBe(
      true,
    );
    expect(supportsTools({ provider: "ollama", model: "gemma3:12b", isLocal: true })).toBe(false);
    // A prefix of a family's name is not that family.
    expect(supportsTools({ provider: "ollama", model: "llama3:8b", isLocal: true })).toBe(false);
  });
});

describe("gateway Investments analysis", () => {
  it("sizes each stage's window for four runs an hour", async () => {
    const stages = [
      ["invest-brief", 4, 3],
      ["invest-research", 20, 3],
      ["invest-explain", 12, 3],
      ["invest-critic", 12, 2],
    ] as const;
    reply = () => "ok";
    for (const [purpose, operations, calls] of stages) {
      for (let i = 0; i < operations; i++) await resolveModelForUser(USERS.investQuota, purpose);
      await expect(resolveModelForUser(USERS.investQuota, purpose)).rejects.toBeInstanceOf(
        LlmRateLimited,
      );
      captured.length = 0;
      const llm = await resolveModelForUser(USERS.budget, purpose);
      for (let i = 0; i < calls; i++) await llm.generateText({ prompt: `try ${i}` });
      await expect(llm.generateText({ prompt: "more" })).rejects.toBeInstanceOf(LlmRateLimited);
      expect(captured).toHaveLength(calls);
    }
  });

  it("makes Claude think hard where it judges, with room for the answer after", async () => {
    reply = () => "ok";
    for (const purpose of ["invest-brief", "invest-research", "invest-explain", "invest-critic"]) {
      const llm = await resolveModelForUser(
        USERS.cloudConsented,
        purpose as Parameters<typeof resolveModelForUser>[1],
      );
      await llm.generateText({ prompt: "p", maxOutputTokens: 1000 });
    }
    expect(captured.map((c) => c.reasoning)).toEqual(["high", "high", "medium", "high"]);
    expect(captured.every((c) => c.maxOutputTokens === 1000 + ANTHROPIC_REASONING_HEADROOM)).toBe(
      true,
    );
  });

  it("reports what a call used, also when its answer is unusable", async () => {
    const used: { inputTokens: number; outputTokens: number }[] = [];
    const llm = await resolveModelForUser(USERS.local, "invest-explain");
    const ask = () =>
      llm.generateStructured({
        prompt: "p",
        schema: z.object({ ok: z.boolean() }),
        onUsage: (u) => used.push(u),
      });
    reply = () => JSON.stringify({ ok: true });
    await ask();
    reply = () => "not json at all";
    await expect(ask()).rejects.toBeInstanceOf(LlmBadAnswer);
    expect(used).toHaveLength(2);
    for (const u of used) {
      expect(u.inputTokens).toBeGreaterThan(0);
      expect(u.outputTokens).toBeGreaterThan(0);
    }
  });

  it("allows 12 reviews an hour, each a batch call plus one repair", async () => {
    for (let i = 0; i < 12; i++) await resolveModelForUser(USERS.reviewQuota, "invest-review");
    await expect(resolveModelForUser(USERS.reviewQuota, "invest-review")).rejects.toBeInstanceOf(
      LlmRateLimited,
    );

    reply = () => "ok";
    const llm = await resolveModelForUser(USERS.budget, "invest-review");
    await llm.generateText({ prompt: "batch" });
    await llm.generateText({ prompt: "repair" });
    await expect(llm.generateText({ prompt: "third" })).rejects.toBeInstanceOf(LlmRateLimited);
    expect(captured).toHaveLength(2);
  });

  it("sends temperature, seed and num_ctx where each provider reads them", async () => {
    reply = () => "ok";
    const call = { prompt: "p", temperature: 0.1, seed: 7, numCtx: 16_384, maxOutputTokens: 900 };
    await (await resolveModelForUser(USERS.local, "invest-explain")).generateText(call);
    await (await resolveModelForUser(USERS.openai, "invest-explain")).generateText(call);
    await (await resolveModelForUser(USERS.cloudConsented, "invest-explain")).generateText(call);

    expect(captured.map((c) => [c.provider, c.seed, c.providerOptions])).toEqual([
      [
        "ollama",
        undefined,
        { ollama: { options: { num_predict: 900, temperature: 0.1, num_ctx: 16_384, seed: 7 } } },
      ],
      ["openai", 7, undefined],
      // Anthropic takes no seed.
      ["anthropic", undefined, undefined],
    ]);
    expect(captured.every((c) => c.temperature === 0.1)).toBe(true);
  });

  it("refuses a prompt over 80% of num_ctx before calling, without spending the budget", async () => {
    reply = () => "ok";
    const llm = await resolveModelForUser(USERS.local, "invest-explain");
    await expect(
      llm.generateText({ prompt: "x".repeat(6_000), numCtx: 2_048 }),
    ).rejects.toBeInstanceOf(LlmPromptTooLong);
    expect(captured).toHaveLength(0);
    for (let i = 0; i < 3; i++) await llm.generateText({ prompt: "short", numCtx: 2_048 });
    expect(captured).toHaveLength(3);
    // Cloud models keep their own window.
    const cloud = await resolveModelForUser(USERS.openai, "invest-explain");
    await cloud.generateText({ prompt: "x".repeat(6_000), numCtx: 2_048 });
    expect(captured).toHaveLength(4);
  });

  it("builds Ollama with a fetch that keeps the prompt whole, for Investments only", async () => {
    ollamaOptions.length = 0;
    await resolveModelForUser(USERS.local, "invest-explain");
    await resolveModelForUser(USERS.local, "invest-review");
    await resolveModelForUser(USERS.local, "chat");
    expect(ollamaOptions.map((o) => typeof o.fetch)).toEqual(["function", "function", "undefined"]);

    const seen: { url: string; body: unknown }[] = [];
    const base = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response("{}");
    }) as typeof fetch;
    const wrapped = strictContextFetch(base);
    await wrapped("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      body: JSON.stringify({ model: "m", stream: false }),
    });
    await wrapped("http://127.0.0.1:11434/api/tags", { method: "GET" });
    expect(seen).toEqual([
      {
        url: "http://127.0.0.1:11434/api/chat",
        body: { model: "m", stream: false, truncate: false, shift: false },
      },
      { url: "http://127.0.0.1:11434/api/tags", body: null },
    ]);
  });

  it("turns an answer that doesn't match the schema into LlmBadAnswer, with the text", async () => {
    reply = () => "not json at all";
    const llm = await resolveModelForUser(USERS.local, "invest-explain");
    const err = await llm
      .generateStructured({ prompt: "p", schema: z.object({ holdings: z.array(z.string()) }) })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmBadAnswer);
    expect((err as InstanceType<typeof LlmBadAnswer>).text).toBe("not json at all");
  });

  it("reads the local model's digest, and has none for cloud models", async () => {
    const digest = "a".repeat(64);
    const tags = (async () =>
      new Response(
        JSON.stringify({
          models: [{ name: "llama-test:latest", model: "llama-test:latest", digest }],
        }),
      )) as typeof fetch;
    const local = { provider: "ollama", model: "llama-test", isLocal: true } as const;
    expect(await modelDigest(local, tags)).toBe(digest);
    expect(await modelDigest({ ...local, model: "other" }, tags)).toBeNull();
    expect(
      await modelDigest({ provider: "openai", model: "gpt", isLocal: false }, tags),
    ).toBeNull();
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await modelDigest(local, down)).toBeNull();
  });
});

describe("gateway files", () => {
  it("sends files beside the prompt in one user message, as an extraction", async () => {
    reply = () => INVOICE_ANSWER;
    const llm = await resolveModelForUser(USERS.cloudConsented, "invest-invoice");
    await llm.generateStructured({
      instructions: "read it",
      prompt: "attached",
      schema: z.object({ units: z.number() }).passthrough(),
      files: [
        { data: new Uint8Array([1, 2, 3]), mediaType: "image/png" },
        { data: new Uint8Array([4, 5]), mediaType: "application/pdf" },
      ],
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]?.files).toEqual(["image/png", "application/pdf"]);
    expect(captured[0]?.text).toContain("attached");
    expect(captured[0]?.reasoning).toBe("none");
  });

  it("reads one invoice per operation", async () => {
    reply = () => INVOICE_ANSWER;
    const llm = await resolveModelForUser(USERS.cloudConsented, "invest-invoice");
    const call = { prompt: "p", schema: z.object({ units: z.number() }).passthrough() };
    await llm.generateStructured(call);
    await expect(llm.generateStructured(call)).rejects.toBeInstanceOf(LlmRateLimited);
  });

  it("hands Ollama the file as base64, which is the only form its provider reads", () => {
    const file = { data: new Uint8Array([1, 2, 3]), mediaType: "image/png" };
    expect(fileData({ provider: "ollama", model: "m", isLocal: true }, file)).toBe("AQID");
    expect(fileData({ provider: "anthropic", model: "m", isLocal: false }, file)).toBe(file.data);
  });

  it("knows which models read images and PDFs", async () => {
    const cloud = (provider: "anthropic" | "google" | "openai", model: string) =>
      fileInputs({ provider, model, isLocal: false });
    expect(await cloud("anthropic", "claude-haiku-5-5")).toEqual({ image: true, pdf: true });
    expect(await cloud("google", "gemini-3.5-flash")).toEqual({ image: true, pdf: true });
    expect(await cloud("openai", "gpt-4o-mini")).toEqual({ image: true, pdf: true });
    expect(await cloud("openai", "gpt-4-turbo")).toEqual({ image: true, pdf: false });
    expect(await cloud("openai", "gpt-3.5-turbo")).toEqual({ image: false, pdf: false });
  });

  it("asks Ollama whether the local model has vision, and falls back to its name", async () => {
    const local = (model: string) => ({ provider: "ollama", model, isLocal: true }) as const;
    const show = (capabilities: string[]) =>
      (async () => new Response(JSON.stringify({ capabilities }))) as typeof fetch;
    expect(await fileInputs(local("custom"), show(["completion", "vision"]))).toEqual({
      image: true,
      pdf: false,
    });
    expect(await fileInputs(local("gemma3:12b"), show(["completion"]))).toEqual({
      image: false,
      pdf: false,
    });
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect((await fileInputs(local("gemma3:12b"), down)).image).toBe(true);
    expect((await fileInputs(local("llama3.1:8b"), down)).image).toBe(false);
  });
});

describe("categorization by merchant", () => {
  const rowsOf = (userId: number) =>
    fixture.db
      .select({
        merchant: schema.transactions.merchantName,
        categoryId: schema.transactions.categoryId,
        source: schema.transactions.categorySource,
        needsReview: schema.transactions.needsReview,
      })
      .from(schema.transactions)
      .where(eqUser(userId));

  it("asks once per merchant, applies the answer to every row, and learns an ai rule", async () => {
    for (let i = 0; i < 3; i++) await addTx(USERS.batch, "ZQX Bakery Uno");
    await addTx(USERS.batch, "ZQX Hardware Dos");
    reply = (prompt) => {
      const ids = [...prompt.matchAll(/^(\d+)\. merchant: (.*?) \|/gm)];
      return JSON.stringify({
        results: ids.map(([, id, merchant]) => ({
          id: Number(id),
          categorySlug: "groceries",
          // Confident about the bakery only.
          confidence: merchant?.includes("Bakery") ? 0.95 : 0.5,
        })),
      });
    };

    const res = await categorizePendingBatch({ userId: USERS.batch });

    expect(captured).toHaveLength(1);
    expect(captured[0]!.text.match(/^\d+\. merchant:/gm)).toHaveLength(2);
    expect(res).toMatchObject({ processed: 4, llmMatched: 4, llmCalls: 1, errors: 0 });
    const rows = await rowsOf(USERS.batch);
    expect(rows.every((r) => r.source === "llm" && r.categoryId != null)).toBe(true);
    // Below 0.7 the answer is kept but flagged for review.
    expect(rows.filter((r) => r.needsReview).map((r) => r.merchant)).toEqual(["ZQX Hardware Dos"]);
    const rules = await fixture.db
      .select({ pattern: schema.categoryRules.matchPattern, by: schema.categoryRules.createdBy })
      .from(schema.categoryRules)
      .where(eqRuleUser(USERS.batch));
    expect(rules).toEqual([{ pattern: "zqx bakery uno", by: "ai" }]);

    // The next charge from the bakery is matched by that rule: no call.
    captured.length = 0;
    await addTx(USERS.batch, "ZQX Bakery Uno");
    // The low-confidence hardware row stays flagged for the user, not re-asked.
    const next = await categorizePendingBatch({ userId: USERS.batch });
    expect(next).toMatchObject({ processed: 1, ruleMatched: 1, llmCalls: 0 });
    expect(captured).toHaveLength(0);
  });

  it("stops sending to a cloud model once consent is revoked during the run", async () => {
    // 30 merchants: two calls' worth, on one handle.
    for (let i = 0; i < 30; i++) await addTx(USERS.revoked, `ZQX Cafe ${i}`);
    const answer = answerAll("groceries", 0.9);
    reply = (prompt) => {
      // Settings → AI provider → Revoke, while the first call is out.
      void fixture.client.execute({
        sql: "UPDATE users SET cloud_llm_consent_at = NULL, cloud_llm_consent_provider = NULL, cloud_llm_consent_model = NULL WHERE id = ?",
        args: [USERS.revoked],
      });
      return answer(prompt);
    };

    const res = await categorizePendingBatch({ userId: USERS.revoked, limit: 100 });

    expect(captured).toHaveLength(1);
    expect(res).toMatchObject({
      processed: 30,
      llmMatched: 25,
      llmCalls: 1,
      skipped: 5,
      llmSkipped: "cloudConsentRequired",
    });
  });

  it("travels: a revoke during a batch stops its next group of places", async () => {
    const consent = { provider: "anthropic", model: "claude-test" };
    const grant = () =>
      fixture.db
        .update(schema.users)
        .set({
          cloudLlmConsentAt: new Date(),
          cloudLlmConsentProvider: consent.provider,
          cloudLlmConsentModel: consent.model,
        })
        .where(eq(schema.users.id, USERS.revoked));
    // 60 places: two groups of up to 50, on one handle.
    const places = Array.from({ length: 60 }, (_, i) => `ZQX Town ${i}`);
    const handle = async () =>
      recheckEachSend(await resolveModelForUser(USERS.revoked, "travel-places"), USERS.revoked);

    await grant();
    reply = () => JSON.stringify({ places: [] });
    await resolveCitiesWithAi(await handle(), places, "ES");
    expect(captured).toHaveLength(2);

    captured.length = 0;
    await grant();
    reply = () => {
      // Settings → AI provider → Revoke, while the first group is out.
      void fixture.client.execute({
        sql: "UPDATE users SET cloud_llm_consent_at = NULL, cloud_llm_consent_provider = NULL, cloud_llm_consent_model = NULL WHERE id = ?",
        args: [USERS.revoked],
      });
      return JSON.stringify({ places: [] });
    };
    await resolveCitiesWithAi(await handle(), places, "ES");
    expect(captured).toHaveLength(1);
  });

  it("stops after the first failed call and reports the provider unavailable", async () => {
    // 30 merchants: two calls' worth.
    for (let i = 0; i < 30; i++) await addTx(USERS.down, `ZQX Shop ${i}`);
    reply = () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
    };

    const res = await categorizePendingBatch({ userId: USERS.down, limit: 100 });

    expect(captured).toHaveLength(1);
    expect(res).toMatchObject({
      processed: 30,
      llmMatched: 0,
      llmCalls: 1,
      skipped: 30,
      llmSkipped: "unavailable",
    });

    // The client then runs with skipLlm: rules and keywords only, no call.
    captured.length = 0;
    const again = await categorizePendingBatch({ userId: USERS.down, skipLlm: true });
    expect(again).toMatchObject({ llmCalls: 0, skipped: 30, llmSkipped: null });
    expect(captured).toHaveLength(0);
  });
});
