import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * A person removed, or a conversation deleted, between the route's checks and
 * its first write. The gateway resolves the model in that gap, so its mock is
 * where the other request gets in.
 */
const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/security/csrf", () => ({ guardCsrf: () => null }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));
const meanwhile = vi.hoisted(() => ({ run: async () => {} }));
const streamText = vi.hoisted(() => vi.fn());
vi.mock("@/lib/llm/gateway", () => ({
  CloudConsentRequired: class extends Error {},
  LlmRateLimited: class extends Error {},
  resolveModelForUser: async () => {
    await meanwhile.run();
    return { info: { provider: "ollama", model: "m" }, streamText };
  },
}));
vi.mock("@/lib/llm/provider", () => ({ supportsTools: () => false }));

const { POST } = await import("./route");
const { startTurn } = await import("@/lib/advisor/conversations");
const s = await import("@/db/schema");
const { eq } = await import("drizzle-orm");

function ask(conversationId?: number): Promise<Response> {
  const body = JSON.stringify({ conversationId, messages: [{ role: "user", content: "hi" }] });
  return POST(
    new NextRequest("http://localhost/api/advisor/chat", {
      method: "POST",
      body,
      headers: { "content-length": String(body.length) },
    }),
  );
}

beforeEach(async () => {
  streamText.mockReset();
  meanwhile.run = async () => {};
  await fixture.db.delete(s.users);
  await fixture.db.insert(s.users).values({ id: 1, encryptionSalt: "s" });
});

const removePerson = async () => {
  await fixture.db.delete(s.users).where(eq(s.users.id, 1));
};

describe("POST /api/advisor/chat", () => {
  it("answers 401 when the person is removed before a new conversation starts", async () => {
    meanwhile.run = removePerson;
    expect((await ask()).status).toBe(401);
    expect(await fixture.db.select().from(s.advisorConversations)).toEqual([]);
    expect(streamText).not.toHaveBeenCalled();
  });

  it("answers 404 when the conversation goes before the message is saved", async () => {
    const id = await startTurn(1, null, "first");
    // The route checks ownership after this, so the delete has to come later:
    // between that check and the insert.
    const real = fixture.db.batch.bind(fixture.db);
    const batch = vi.spyOn(fixture.db, "batch").mockImplementationOnce(async (q) => {
      await removePerson();
      return real(q);
    });
    expect((await ask(id)).status).toBe(404);
    batch.mockRestore();
    expect(await fixture.db.select().from(s.advisorMessages)).toEqual([]);
    expect(streamText).not.toHaveBeenCalled();
  });
});
