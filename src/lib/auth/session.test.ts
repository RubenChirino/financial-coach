import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * These tests lock in the fix for the lock-page reload bug. The previous
 * in-memory Map implementation lost all sessions whenever the dev server
 * restarted; the DB-backed version must survive anything short of
 * `DELETE FROM sessions`.
 */

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/env", () => ({
  env: () => ({
    APP_SECRET: "test-app-secret-0123456789abcdef0123456789abcdef",
    NODE_ENV: "test",
  }),
}));

const { eq } = await import("drizzle-orm");
const { sessions } = await import("@/db/schema");
const {
  ACTIVITY_WRITE_EVERY_MS,
  createSession,
  destroyAllSessions,
  destroySession,
  getSessionByToken,
  INACTIVITY_MS,
} = await import("./session");

const USER_ID = 42;
const ENCRYPTION_KEY = Buffer.alloc(32, 7);

beforeAll(async () => {
  // Minimal user row so the FK is satisfiable. We bypass Drizzle here because
  // the users table has many required columns and we only need the id to exist.
  await fixture.client.execute(
    `INSERT INTO users (id, pin_hash, pin_salt, encryption_salt, language, currency, llm_provider, llm_model) VALUES (${USER_ID}, 'h', 's', 's', 'es', 'EUR', 'ollama', 'test')`,
  );
});

beforeEach(async () => {
  await fixture.client.execute("DELETE FROM sessions");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("session store", () => {
  it("round-trips a session and returns the same encryption key", async () => {
    const token = await createSession(USER_ID, ENCRYPTION_KEY);
    expect(typeof token).toBe("string");
    expect(token.length).toBeGreaterThanOrEqual(32);

    const session = await getSessionByToken(token);
    expect(session).not.toBeNull();
    expect(session?.userId).toBe(USER_ID);
    expect(session?.encryptionKey.equals(ENCRYPTION_KEY)).toBe(true);
  });

  it("stores the token hashed, not plaintext (theft resistance)", async () => {
    const token = await createSession(USER_ID, ENCRYPTION_KEY);
    const rows = await fixture.db.select().from(sessions);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).not.toBe(token);
    expect(rows[0]?.tokenHash).toHaveLength(64); // sha256 hex
  });

  it("stores the encryption key wrapped, not plaintext", async () => {
    await createSession(USER_ID, ENCRYPTION_KEY);
    const rows = await fixture.db.select().from(sessions);
    const wrapped = rows[0]?.wrappedKey ?? "";
    const raw = ENCRYPTION_KEY.toString("base64");
    expect(wrapped).not.toContain(raw);
  });

  it("tags the wrapped key with the versioned format", async () => {
    await createSession(USER_ID, ENCRYPTION_KEY);
    const rows = await fixture.db.select().from(sessions);
    expect(rows[0]?.wrappedKey).toMatch(/^v2:/);
  });

  it("binds a wrapped key to its own row: a copy into another row doesn't open", async () => {
    const a = await createSession(USER_ID, ENCRYPTION_KEY);
    const b = await createSession(USER_ID, Buffer.alloc(32, 9));
    const { createHash } = await import("node:crypto");
    const hashOf = (t: string) => createHash("sha256").update(t).digest("hex");
    const [rowA] = await fixture.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, hashOf(a)));
    await fixture.db
      .update(sessions)
      .set({ wrappedKey: rowA?.wrappedKey ?? "" })
      .where(eq(sessions.tokenHash, hashOf(b)));
    expect(await getSessionByToken(b)).toBeNull();
    expect((await getSessionByToken(a))?.encryptionKey.equals(ENCRYPTION_KEY)).toBe(true);
  });

  it("still opens a session row written in the legacy format", async () => {
    const { createHash } = await import("node:crypto");
    const { deriveKey, encrypt } = await import("@/lib/crypto");
    const token = "legacy-token-0123456789abcdef";
    const wrapKey = deriveKey(
      "test-app-secret-0123456789abcdef0123456789abcdef",
      "financial-coach::session-wrap::v1",
    );
    const at = new Date();
    await fixture.db.insert(sessions).values({
      tokenHash: createHash("sha256").update(token).digest("hex"),
      userId: USER_ID,
      wrappedKey: encrypt(ENCRYPTION_KEY.toString("base64"), wrapKey),
      createdAt: at,
      lastActivityAt: at,
    });
    expect((await getSessionByToken(token))?.encryptionKey.equals(ENCRYPTION_KEY)).toBe(true);
  });

  it("returns null for unknown tokens", async () => {
    expect(await getSessionByToken("nonsense")).toBeNull();
    expect(await getSessionByToken(undefined)).toBeNull();
    expect(await getSessionByToken("")).toBeNull();
  });

  it("expires sessions past the inactivity window", async () => {
    const token = await createSession(USER_ID, ENCRYPTION_KEY);
    // Backdate last_activity_at so the record looks stale.
    const stale = Date.now() - INACTIVITY_MS - 1000;
    await fixture.client.execute({
      sql: "UPDATE sessions SET last_activity_at = ? WHERE 1=1",
      args: [stale],
    });

    expect(await getSessionByToken(token)).toBeNull();
    // Stale row gets cleaned up on access.
    const rows = await fixture.db.select().from(sessions);
    expect(rows).toHaveLength(0);
  });

  it("bumps a stale last_activity_at on read (sliding expiry)", async () => {
    const token = await createSession(USER_ID, ENCRYPTION_KEY);
    // Backdate to just inside the window.
    const inWindow = Date.now() - INACTIVITY_MS + 60_000;
    await fixture.client.execute({
      sql: "UPDATE sessions SET last_activity_at = ? WHERE 1=1",
      args: [inWindow],
    });

    await getSessionByToken(token);
    const row = (await fixture.db.select().from(sessions))[0];
    expect(row?.lastActivityAt.getTime()).toBeGreaterThan(inWindow);
  });

  it("skips the activity write while the stored value is under a minute old", async () => {
    const token = await createSession(USER_ID, ENCRYPTION_KEY);
    const recent = Date.now() - ACTIVITY_WRITE_EVERY_MS / 2;
    await fixture.client.execute({
      sql: "UPDATE sessions SET last_activity_at = ? WHERE 1=1",
      args: [recent],
    });
    const update = vi.spyOn(fixture.db, "update");

    const session = await getSessionByToken(token);
    expect(session?.lastActivityAt).toBe(recent);
    expect(update).not.toHaveBeenCalled();
    const row = (await fixture.db.select().from(sessions))[0];
    expect(row?.lastActivityAt.getTime()).toBe(recent);
  });

  it("destroySession removes the row", async () => {
    const token = await createSession(USER_ID, ENCRYPTION_KEY);
    await destroySession(token);
    expect(await getSessionByToken(token)).toBeNull();
    expect(await fixture.db.select().from(sessions)).toHaveLength(0);
  });

  it("destroySession is a no-op for undefined/empty tokens", async () => {
    await createSession(USER_ID, ENCRYPTION_KEY);
    await destroySession(undefined);
    await destroySession("");
    expect(await fixture.db.select().from(sessions)).toHaveLength(1);
  });

  it("destroyAllSessions clears every row", async () => {
    await createSession(USER_ID, ENCRYPTION_KEY);
    await createSession(USER_ID, ENCRYPTION_KEY);
    await destroyAllSessions();
    expect(await fixture.db.select().from(sessions)).toHaveLength(0);
  });

  it("issues distinct tokens for back-to-back sessions", async () => {
    const a = await createSession(USER_ID, ENCRYPTION_KEY);
    const b = await createSession(USER_ID, ENCRYPTION_KEY);
    expect(a).not.toBe(b);
    expect(await fixture.db.select().from(sessions)).toHaveLength(2);
  });

  it("survives a simulated process restart (the actual bug)", async () => {
    // This is the regression test for the reported symptom: user enters PIN,
    // session is created, dev server restarts (HMR re-evaluating the module),
    // user's next request arrives carrying the same cookie — and should still
    // find their session. Under the old Map implementation this step failed.
    const token = await createSession(USER_ID, ENCRYPTION_KEY);

    vi.resetModules();
    const { getSessionByToken: freshGet } = await import("./session");
    const session = await freshGet(token);

    expect(session).not.toBeNull();
    expect(session?.userId).toBe(USER_ID);
    expect(session?.encryptionKey.equals(ENCRYPTION_KEY)).toBe(true);
  });
});
