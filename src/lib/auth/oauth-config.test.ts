import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Hosted (OAuth) mode records consent for the model a person uses: the real
 * `signIn` and `jwt` callbacks, with Auth.js and the OAuth providers stubbed
 * out and an in-memory database. No network.
 */

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const testEnv = vi.hoisted(() => ({
  APP_SECRET: "test-app-secret-0123456789abcdef0123456789abcdef",
  APP_SECRET_PREVIOUS: undefined as string | undefined,
  AUTH_MODE: "oauth" as "local" | "oauth",
  AUTH_SECRET: "test-auth-secret",
  NODE_ENV: "test",
  LLM_PROVIDER: "ollama",
  OLLAMA_MODEL: "llama-test",
  ANTHROPIC_API_KEY: "test-key",
  ANTHROPIC_MODEL: "claude-test",
  OPENAI_API_KEY: undefined as string | undefined,
  OPENAI_MODEL: "gpt-test",
  GOOGLE_GENERATIVE_AI_API_KEY: "test-key",
  GOOGLE_MODEL: "gemini-test",
}));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

// The config Auth.js would be built from; its callbacks are what is tested.
const captured = vi.hoisted(() => ({ config: null as null | { callbacks: Callbacks } }));
interface Callbacks {
  signIn(args: {
    user: { email?: string | null; name?: string | null; image?: string | null };
    account: { provider: string } | null;
    profile?: unknown;
  }): Promise<boolean>;
  jwt(args: { token: { userId?: number }; user?: { email?: string | null } }): Promise<{
    userId?: number;
  }>;
}
vi.mock("next-auth", () => ({
  default: (config: { callbacks: Callbacks }) => {
    captured.config = config;
    return {
      handlers: {},
      auth: async () => null,
      signIn: async () => {},
      signOut: async () => {},
    };
  },
}));
vi.mock("next-auth/providers/google", () => ({ default: () => ({ id: "google" }) }));
vi.mock("next-auth/providers/github", () => ({ default: () => ({ id: "github" }) }));
vi.mock("next-auth/providers/microsoft-entra-id", () => ({
  default: () => ({ id: "microsoft-entra-id" }),
}));

const { eq } = await import("drizzle-orm");
const { users } = await import("@/db/schema");
const { generateSalt } = await import("@/lib/crypto");
const { updateUserLlm } = await import("./user");
await import("./oauth-config");
const callbacks = () => {
  if (!captured.config) throw new Error("oauth-config did not build its Auth.js config");
  return captured.config.callbacks;
};

const consentOf = async (email: string) => {
  const row = await fixture.db.query.users.findFirst({ where: eq(users.email, email) });
  return {
    provider: row?.cloudLlmConsentProvider ?? null,
    model: row?.cloudLlmConsentModel ?? null,
    at: row?.cloudLlmConsentAt ?? null,
  };
};

async function seedOAuthUser(
  email: string,
  prefs: { provider: "anthropic" | "google" | "openai" | "ollama"; model: string },
  consent: { provider: string; model: string } | null,
) {
  const [row] = await fixture.db
    .insert(users)
    .values({
      email,
      oauthProvider: "google",
      encryptionSalt: generateSalt(),
      llmProvider: prefs.provider,
      llmModel: prefs.model,
      cloudLlmConsentAt: consent ? new Date(Date.now() - 60_000) : null,
      cloudLlmConsentProvider: consent?.provider ?? null,
      cloudLlmConsentModel: consent?.model ?? null,
    })
    .returning({ id: users.id });
  if (!row) throw new Error("seed failed");
  return row.id;
}

beforeEach(async () => {
  await fixture.client.execute("DELETE FROM users");
});

describe("signIn: a new hosted user", () => {
  it("records consent for the provider and model they start on", async () => {
    const ok = await callbacks().signIn({
      user: { email: "New@Example.test", name: "New" },
      account: { provider: "google" },
      profile: { email_verified: true },
    });
    expect(ok).toBe(true);
    const consent = await consentOf("new@example.test");
    expect(consent.at).toBeInstanceOf(Date);
    expect(consent).toMatchObject({ provider: "google", model: "gemini-test" });
  });
});

describe("jwt: the first call after sign-in", () => {
  it("records the current target when the stored consent names another one", async () => {
    const id = await seedOAuthUser(
      "old@example.test",
      { provider: "anthropic", model: "claude-opus-5-5" },
      { provider: "google", model: "gemini-test" },
    );
    const token = await callbacks().jwt({ token: {}, user: { email: "old@example.test" } });
    expect(token.userId).toBe(id);
    expect(await consentOf("old@example.test")).toMatchObject({
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
  });

  it("records it for a person who never had a consent", async () => {
    await seedOAuthUser("none@example.test", { provider: "google", model: "gemini-test" }, null);
    await callbacks().jwt({ token: {}, user: { email: "none@example.test" } });
    expect(await consentOf("none@example.test")).toMatchObject({
      provider: "google",
      model: "gemini-test",
    });
  });

  it("leaves a consent that already covers the target as it was", async () => {
    await seedOAuthUser(
      "same@example.test",
      { provider: "google", model: "gemini-test" },
      { provider: "google", model: "gemini-test" },
    );
    const before = await consentOf("same@example.test");
    await callbacks().jwt({ token: {}, user: { email: "same@example.test" } });
    expect(await consentOf("same@example.test")).toEqual(before);
  });

  it("does not replace a Settings save that lands between its read and its write", async () => {
    const id = await seedOAuthUser(
      "race@example.test",
      { provider: "anthropic", model: "claude-opus-5-5" },
      null,
    );
    // The jwt callback reads target A; before it writes, hosted Settings
    // moves the person to B and records consent for B.
    const findFirst = fixture.db.query.users.findFirst.bind(fixture.db.query.users);
    const spy = vi.spyOn(fixture.db.query.users, "findFirst").mockImplementationOnce(((
      ...args: Parameters<typeof findFirst>
    ) =>
      findFirst(...args).then(async (row) => {
        await updateUserLlm(id, "google", "gemini-test", { impliedConsent: true });
        return row;
      })) as typeof findFirst);
    try {
      await callbacks().jwt({ token: {}, user: { email: "race@example.test" } });
    } finally {
      spy.mockRestore();
    }
    const row = await fixture.db.query.users.findFirst({ where: eq(users.id, id) });
    expect(row).toMatchObject({
      llmProvider: "google",
      llmModel: "gemini-test",
      cloudLlmConsentProvider: "google",
      cloudLlmConsentModel: "gemini-test",
    });
  });

  it("does nothing on later calls, once the token carries the user", async () => {
    await seedOAuthUser("later@example.test", { provider: "google", model: "gemini-test" }, null);
    await callbacks().jwt({ token: { userId: 99 }, user: { email: "later@example.test" } });
    expect((await consentOf("later@example.test")).at).toBeNull();
  });
});
