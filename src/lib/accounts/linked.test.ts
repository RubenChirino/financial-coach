import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, institutions, requisitions, users } = await import("@/db/schema");
const { hasLinkedAccounts } = await import("./linked");
const { IMPORTED_REFERENCE } = await import("./local-institutions");

// One user per case, so each starts from what it inserts.
const NONE = 1;
const OTHER_USER = 2;
const TRUELAYER = 3;
const PENDING = 4;
const IMPORTED = 5;
const LINKED = 6;
const EMPTY = 7;

let nextId = 1;
async function connection(
  userId: number,
  over: Partial<typeof requisitions.$inferInsert> = {},
  withAccount = true,
) {
  const id = nextId++;
  await fixture.db.insert(requisitions).values({
    id,
    userId,
    institutionId: 1,
    providerRequisitionId: `ENC-${id}`,
    status: "linked",
    reference: `r${id}`,
    ...over,
  });
  if (withAccount) {
    await fixture.db.insert(accounts).values({
      id,
      userId,
      requisitionId: id,
      providerAccountId: `ENC-A${id}`,
      name: `A${id}`,
      currency: "EUR",
    });
  }
}

beforeAll(async () => {
  await fixture.db.insert(users).values(
    [NONE, OTHER_USER, TRUELAYER, PENDING, IMPORTED, LINKED, EMPTY].map((id) => ({
      id,
      encryptionSalt: "a",
    })),
  );
  await fixture.db
    .insert(institutions)
    .values({ id: 1, providerInstitutionId: "I", name: "Bank", country: "ES" });
  await connection(OTHER_USER);
  await connection(TRUELAYER, { provider: "truelayer" });
  await connection(PENDING, { status: "created" });
  // Stored with the default provider, as the import does.
  await connection(IMPORTED, { reference: IMPORTED_REFERENCE });
  await connection(LINKED);
  await connection(EMPTY, {}, false);
});

describe("hasLinkedAccounts", () => {
  it("is false with nothing to sync: a missing key then isn't a failure", async () => {
    expect(await hasLinkedAccounts(NONE, "gocardless")).toBe(false);
    expect(await hasLinkedAccounts(EMPTY, "gocardless")).toBe(false);
  });

  it("doesn't count another user's, another provider's or an unfinished link", async () => {
    expect(await hasLinkedAccounts(NONE, "truelayer")).toBe(false);
    expect(await hasLinkedAccounts(TRUELAYER, "gocardless")).toBe(false);
    expect(await hasLinkedAccounts(TRUELAYER, "truelayer")).toBe(true);
    expect(await hasLinkedAccounts(PENDING, "gocardless")).toBe(false);
  });

  it("leaves out imported accounts, stored under the default provider", async () => {
    expect(await hasLinkedAccounts(IMPORTED, "gocardless")).toBe(false);
  });

  it("is true for a real linked account: a missing key then is a failure", async () => {
    expect(await hasLinkedAccounts(LINKED, "gocardless")).toBe(true);
    expect(await hasLinkedAccounts(OTHER_USER, "gocardless")).toBe(true);
  });
});
