import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Both providers' "sync everything" actions, at their boundary: nothing
 * linked skips the keys and the sync, linked accounts without keys fail, and
 * a sync's failed count reaches the caller. Providers are mocked; no network.
 */
const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const session = vi.hoisted(() => ({ userId: 0 }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({
    userId: session.userId,
    isGuest: false,
    encryptionKey: Buffer.alloc(32),
  }),
}));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: {} }));
const keys = vi.hoisted(() => ({ gocardless: vi.fn(), truelayer: vi.fn() }));
const syncs = vi.hoisted(() => ({ gocardless: vi.fn(), truelayer: vi.fn() }));
vi.mock("@/lib/gocardless/credentials", () => ({
  loadGoCardlessCredentials: keys.gocardless,
  saveGoCardlessCredentials: vi.fn(),
  deleteGoCardlessCredentials: vi.fn(),
}));
vi.mock("@/lib/truelayer/credentials", () => ({
  loadTrueLayerCredentials: keys.truelayer,
  saveTrueLayerCredentials: vi.fn(),
  deleteTrueLayerCredentials: vi.fn(),
}));
vi.mock("@/lib/gocardless/sync", () => ({
  syncGoCardlessAccounts: syncs.gocardless,
  createRequisition: vi.fn(),
  linkRequisitionAccounts: vi.fn(),
}));
vi.mock("@/lib/truelayer/sync", () => ({
  syncTrueLayerAccounts: syncs.truelayer,
  createTrueLayerPendingConnection: vi.fn(),
  finalizeTrueLayerConnection: vi.fn(),
  upsertTrueLayerInstitution: vi.fn(),
}));

const { accounts, institutions, requisitions, users } = await import("@/db/schema");
const { syncAllAccountsAction } = await import("@/lib/gocardless/actions");
const { syncAllTrueLayerAccountsAction } = await import("@/lib/truelayer/actions");
const { NOTHING_LINKED } = await import("./linked");

const NOTHING = 1;
const GOCARDLESS = 2;
const TRUELAYER = 3;
const RESULT = { inserted: 4, skipped: 1, accounts: 3, failed: 2, ruleMatched: 0 };

beforeAll(async () => {
  const { db } = fixture;
  await db
    .insert(users)
    .values([NOTHING, GOCARDLESS, TRUELAYER].map((id) => ({ id, encryptionSalt: "s" })));
  await db
    .insert(institutions)
    .values({ id: 1, providerInstitutionId: "I", name: "Bank", country: "ES" });
  for (const [id, provider] of [
    [GOCARDLESS, "gocardless"],
    [TRUELAYER, "truelayer"],
  ] as const) {
    await db.insert(requisitions).values({
      id,
      userId: id,
      institutionId: 1,
      providerRequisitionId: `ENC-${id}`,
      status: "linked",
      reference: `r${id}`,
      provider,
    });
    await db
      .insert(accounts)
      .values({ id, userId: id, requisitionId: id, providerAccountId: `A${id}`, name: "Main" });
  }
});

beforeEach(() => {
  for (const f of [keys.gocardless, keys.truelayer, syncs.gocardless, syncs.truelayer]) {
    f.mockReset();
  }
});

const cases = [
  { name: "GoCardless", provider: "gocardless", user: GOCARDLESS, run: syncAllAccountsAction },
  {
    name: "TrueLayer",
    provider: "truelayer",
    user: TRUELAYER,
    run: syncAllTrueLayerAccountsAction,
  },
] as const;

describe.each(cases)("$name sync of every account", ({ provider, user, run }) => {
  it("has nothing to do with nothing linked: no keys read, no sync", async () => {
    session.userId = NOTHING;
    expect(await run()).toEqual({ ok: true, data: NOTHING_LINKED });
    expect(keys[provider]).not.toHaveBeenCalled();
    expect(syncs[provider]).not.toHaveBeenCalled();
  });

  it("fails with linked accounts and no keys", async () => {
    session.userId = user;
    keys[provider].mockResolvedValue(null);
    const res = await run();
    expect(res.ok).toBe(false);
    expect(syncs[provider]).not.toHaveBeenCalled();
  });

  it("passes on the accounts that failed to sync", async () => {
    session.userId = user;
    keys[provider].mockResolvedValue({ secretId: "id", secretKey: "key" });
    syncs[provider].mockResolvedValue(RESULT);
    expect(await run()).toEqual({ ok: true, data: RESULT });
    expect(syncs[provider]).toHaveBeenCalledOnce();
  });

  it("answers as signed out when the person was removed meanwhile, and names any other failure", async () => {
    session.userId = user;
    keys[provider].mockResolvedValue({ secretId: "id", secretKey: "key" });
    syncs[provider].mockRejectedValueOnce(
      new Error("Failed query", {
        cause: new Error("SQLITE_CONSTRAINT: no such user: transactions.user_id"),
      }),
    );
    expect(await run()).toEqual({ ok: false, error: "unauthenticated" });
    syncs[provider].mockRejectedValueOnce(new Error("bank is down"));
    expect(await run()).toEqual({ ok: false, error: "bank is down" });
  });
});
