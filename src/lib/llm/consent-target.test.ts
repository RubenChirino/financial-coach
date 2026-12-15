import { MockLanguageModelV4 } from "ai/test";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Cloud consent covers the provider and model it was given for, and nothing
 * else. A consent for target A, with the person now on target B (Settings, or
 * a row from before consents named their target), is refused by the gateway
 * and by every caller that sends data — the Coach chat, the invoice reader
 * and the recommendations' consent state — until they consent to B.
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
  GOOGLE_GENERATIVE_AI_API_KEY: undefined as string | undefined,
  GOOGLE_MODEL: "gemini-test",
}));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/security/csrf", () => ({ guardCsrf: () => null }));
const USER = 1;
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));

/** Every model call that left the app: provider and model. */
const sent: { provider: string; modelId: string }[] = [];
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
const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function mockModel(provider: string, modelId: string) {
  return new MockLanguageModelV4({
    provider,
    modelId,
    doGenerate: async () => {
      sent.push({ provider, modelId });
      return {
        content: [{ type: "text", text: INVOICE_ANSWER }],
        finishReason: { unified: "stop", raw: undefined },
        usage: USAGE,
        warnings: [],
      };
    },
    doStream: async () => {
      sent.push({ provider, modelId });
      const { convertArrayToReadableStream } = await import("ai/test");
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
vi.mock("ollama-ai-provider-v2", () => ({
  createOllama: () => (id: string) => mockModel("ollama", id),
}));

const s = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { allowedModelForUser, CloudConsentRequired, resolveModelForUser } = await import(
  "./gateway"
);
const { POST: chat } = await import("@/app/api/advisor/chat/route");
const { readInvoiceAction } = await import("@/lib/investments/invoice/actions");
const { llmStateFor } = await import("@/lib/investments/recommendations");
const { getAdvisorProviderStateAction, grantCloudLlmConsentAction, revokeCloudLlmConsentAction } =
  await import("@/lib/advisor/actions");
const { updateLlmAction } = await import("@/lib/settings/actions");
const { cloudConsentState } = await import("./consent-state");
const { _resetAll } = await import("@/lib/security/rate-limit");
const { jsPDF } = await import("jspdf");

const A = { provider: "anthropic", model: "claude-opus-5-5" } as const;
const B = { provider: "openai", model: "gpt-4o-mini" } as const;

async function choose(target: { provider: "anthropic" | "openai"; model: string }) {
  await fixture.db
    .update(s.users)
    .set({ llmProvider: target.provider, llmModel: target.model })
    .where(eq(s.users.id, USER));
}

async function row() {
  const [u] = await fixture.db.select().from(s.users).where(eq(s.users.id, USER));
  return u!;
}

function ask(): Promise<Response> {
  const body = JSON.stringify({ messages: [{ role: "user", content: "hi" }] });
  return chat(
    new NextRequest("http://localhost/api/advisor/chat", {
      method: "POST",
      body,
      headers: { "content-length": String(body.length) },
    }),
  );
}

function invoiceForm(): FormData {
  const doc = new jsPDF();
  doc.text("WERTPAPIERABRECHNUNG KAUF NVIDIA US67066G1040", 15, 20);
  const form = new FormData();
  form.set(
    "file",
    new File([doc.output("arraybuffer")], "invoice.pdf", { type: "application/pdf" }),
  );
  return form;
}

/** Consented to A, now on B: the state a Settings change used to leave. */
async function consentedToAOnB() {
  await choose(A);
  expect(await grantCloudLlmConsentAction(A)).toEqual({ ok: true });
  await choose(B);
}

beforeEach(async () => {
  sent.length = 0;
  _resetAll();
  testEnv.AUTH_MODE = "local";
  await fixture.db.delete(s.users);
  await fixture.db.insert(s.users).values({ id: USER, encryptionSalt: "s" });
});

describe("consent records the target it was given for", () => {
  it("stores the provider and model the grant checked", async () => {
    await choose(A);
    expect(await grantCloudLlmConsentAction(A)).toEqual({ ok: true });
    expect(await row()).toMatchObject({
      cloudLlmConsentProvider: A.provider,
      cloudLlmConsentModel: A.model,
    });
    expect((await row()).cloudLlmConsentAt).toBeInstanceOf(Date);
  });

  it("revoking clears the target too", async () => {
    await choose(A);
    await grantCloudLlmConsentAction(A);
    await revokeCloudLlmConsentAction();
    expect(await row()).toMatchObject({
      cloudLlmConsentAt: null,
      cloudLlmConsentProvider: null,
      cloudLlmConsentModel: null,
    });
  });
});

describe("a consent for A does not cover B", () => {
  it("the gateway refuses B, before any call, and a fresh grant for B allows it", async () => {
    await consentedToAOnB();
    await expect(resolveModelForUser(USER, "chat")).rejects.toBeInstanceOf(CloudConsentRequired);
    await expect(allowedModelForUser(USER)).rejects.toBeInstanceOf(CloudConsentRequired);
    expect(sent).toEqual([]);

    expect(await grantCloudLlmConsentAction(B)).toEqual({ ok: true });
    expect((await resolveModelForUser(USER, "chat")).info).toMatchObject(B);
    expect(await allowedModelForUser(USER)).toMatchObject(B);
  });

  it("also another model of the same provider", async () => {
    await choose(A);
    await grantCloudLlmConsentAction(A);
    await choose({ provider: "anthropic", model: "claude-haiku-5-5" });
    await expect(resolveModelForUser(USER, "chat")).rejects.toBeInstanceOf(CloudConsentRequired);
  });

  it("a consent naming no target (a row the migration could not fill) covers nothing", async () => {
    await choose(B);
    await fixture.db
      .update(s.users)
      .set({ cloudLlmConsentAt: new Date() })
      .where(eq(s.users.id, USER));
    await expect(resolveModelForUser(USER, "chat")).rejects.toBeInstanceOf(CloudConsentRequired);
  });

  it("the Coach chat answers 403 cloudConsentRequired, then answers after the grant for B", async () => {
    await consentedToAOnB();
    const refused = await ask();
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "cloudConsentRequired" });
    expect(await fixture.db.select().from(s.advisorMessages)).toEqual([]);
    expect(sent).toEqual([]);

    await grantCloudLlmConsentAction(B);
    const answered = await ask();
    expect(answered.status).toBe(200);
    await answered.text();
    expect(sent).toEqual([{ provider: B.provider, modelId: B.model }]);
  });

  it("the invoice upload asks again, then reads with B after the grant", async () => {
    await consentedToAOnB();
    expect(await readInvoiceAction(invoiceForm())).toEqual({
      ok: false,
      error: "cloudConsentRequired",
    });
    expect(sent).toEqual([]);

    await grantCloudLlmConsentAction(B);
    const read = await readInvoiceAction(invoiceForm());
    expect(read.ok).toBe(true);
    expect(sent).toEqual([{ provider: B.provider, modelId: B.model }]);
  });

  it("the Coach and the recommendations show the consent dialog again, for B", async () => {
    await consentedToAOnB();
    expect(await getAdvisorProviderStateAction()).toMatchObject({ ...B, consentNeeded: true });
    expect(await llmStateFor(USER)).toMatchObject({ ...B, consentNeeded: true });

    await grantCloudLlmConsentAction(B);
    expect(await getAdvisorProviderStateAction()).toMatchObject({ ...B, consentNeeded: false });
    expect(await llmStateFor(USER)).toMatchObject({ ...B, consentNeeded: false });
  });

  it("a grant for the model a stale dialog showed records nothing", async () => {
    await consentedToAOnB();
    expect(await grantCloudLlmConsentAction(A)).toEqual({ ok: false, error: "providerChanged" });
    expect(await row()).toMatchObject({ cloudLlmConsentProvider: A.provider });
  });
});

describe("Settings does not carry consent to a new target", () => {
  it("another choice clears the consent, so going back to A asks again too", async () => {
    await choose(A);
    await grantCloudLlmConsentAction(A);
    await updateLlmAction(B.provider, B.model);
    expect(await row()).toMatchObject({
      llmProvider: B.provider,
      llmModel: B.model,
      cloudLlmConsentAt: null,
      cloudLlmConsentProvider: null,
      cloudLlmConsentModel: null,
    });

    await updateLlmAction(A.provider, A.model);
    await expect(resolveModelForUser(USER, "chat")).rejects.toBeInstanceOf(CloudConsentRequired);
  });

  it("saving the same choice keeps it", async () => {
    await choose(A);
    await grantCloudLlmConsentAction(A);
    await updateLlmAction(A.provider, ` ${A.model} `);
    expect(await row()).toMatchObject({ cloudLlmConsentProvider: A.provider });
    expect((await resolveModelForUser(USER, "chat")).info).toMatchObject(A);
  });

  it("in hosted mode, where signing in is the consent, the new target is recorded", async () => {
    testEnv.AUTH_MODE = "oauth";
    await choose(A);
    await grantCloudLlmConsentAction(A);
    await updateLlmAction(B.provider, B.model);
    expect(await row()).toMatchObject({
      cloudLlmConsentProvider: B.provider,
      cloudLlmConsentModel: B.model,
    });
    expect((await resolveModelForUser(USER, "chat")).info).toMatchObject(B);
  });
});

describe("the grant, when the model changes during it", () => {
  it("records nothing for a model chosen after the check", async () => {
    await choose(B);
    // The grant read the person before a Settings save in another tab.
    const stale = { ...(await row()), llmProvider: A.provider, llmModel: A.model };
    const read = vi.spyOn(fixture.db.query.users, "findFirst").mockResolvedValueOnce(stale);
    try {
      expect(await grantCloudLlmConsentAction(A)).toEqual({ ok: false, error: "providerChanged" });
    } finally {
      read.mockRestore();
    }
    expect(await row()).toMatchObject({ cloudLlmConsentAt: null, cloudLlmConsentProvider: null });
  });
});

describe("the permission control in Settings → AI provider", () => {
  it("shows B as not allowed while the consent is for A, allows it, then revokes it", async () => {
    await consentedToAOnB();
    const before = cloudConsentState(await row());
    expect(before).toMatchObject({ kind: "needed", ...B });

    // What its dialog sends: the saved model it showed.
    expect(
      await grantCloudLlmConsentAction({ provider: before.provider, model: before.model }),
    ).toEqual({ ok: true });
    const allowed = cloudConsentState(await row());
    expect(allowed).toMatchObject({ kind: "allowed", ...B });
    expect(allowed.kind === "allowed" && allowed.since).toBeInstanceOf(Date);
    expect((await resolveModelForUser(USER, "chat")).info).toMatchObject(B);

    expect(await revokeCloudLlmConsentAction()).toEqual({ ok: true });
    expect(cloudConsentState(await row())).toMatchObject({ kind: "needed", ...B });
    await expect(resolveModelForUser(USER, "chat")).rejects.toBeInstanceOf(CloudConsentRequired);
    await expect(allowedModelForUser(USER)).rejects.toBeInstanceOf(CloudConsentRequired);
    expect(sent).toEqual([]);
  });

  it("asks nothing for a local model, whatever consent is stored", async () => {
    await fixture.db
      .update(s.users)
      .set({ llmProvider: "ollama", llmModel: "llama-test", cloudLlmConsentAt: null })
      .where(eq(s.users.id, USER));
    expect(cloudConsentState(await row())).toEqual({
      kind: "local",
      provider: "ollama",
      model: "llama-test",
    });
  });

  it("a grant from a Settings page left open on an older model records nothing", async () => {
    await choose(A);
    const shown = cloudConsentState(await row());
    await choose(B);
    expect(
      await grantCloudLlmConsentAction({ provider: shown.provider, model: shown.model }),
    ).toEqual({ ok: false, error: "providerChanged" });
    expect(cloudConsentState(await row())).toMatchObject({ kind: "needed", ...B });
  });

  it("Revoke takes back only the consent the page shows, not a newer one for another model", async () => {
    await choose(A);
    await grantCloudLlmConsentAction(A);
    // Another tab: saves B and allows it.
    await updateLlmAction(B.provider, B.model);
    expect(await grantCloudLlmConsentAction(B)).toEqual({ ok: true });

    // The first tab, still showing A, revokes.
    expect(await revokeCloudLlmConsentAction(A)).toEqual({ ok: false, error: "providerChanged" });
    expect(cloudConsentState(await row())).toMatchObject({ kind: "allowed", ...B });

    expect(await revokeCloudLlmConsentAction(B)).toEqual({ ok: true });
    expect(cloudConsentState(await row())).toMatchObject({ kind: "needed", ...B });
    // Pressed again (a second tab): already done.
    expect(await revokeCloudLlmConsentAction(B)).toEqual({ ok: true });
  });
});
