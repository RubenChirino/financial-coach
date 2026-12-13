import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, institutions, requisitions, balanceHistory, users } = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { snapshotBalances } = await import("./history");

const USER = 1;

/**
 * A fresh user with a cash account and a car loan, and nothing else: every
 * test starts here, so each one passes alone (`vitest -t`) as well as in the full file.
 */
async function seed(): Promise<void> {
  for (const table of ["balance_history", "accounts", "requisitions", "institutions", "users"]) {
    await fixture.client.execute(`DELETE FROM ${table}`);
  }
  // balance_history.user_id is a CREATE-TABLE foreign key (enforced), so a real
  // user row must exist.
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "salt" });
  const inst = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "INST-1", name: "Bank", logoUrl: null, country: "ES" })
    .returning({ id: institutions.id });
  const req = await fixture.db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst[0]!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "ref",
      link: null,
    })
    .returning({ id: requisitions.id });
  await fixture.db.insert(accounts).values([
    {
      userId: USER,
      requisitionId: req[0]!.id,
      providerAccountId: "ENC-CASH",
      name: "Cash",
      kind: "cash",
      isManual: true,
      balanceCents: 50_000,
      currency: "EUR",
    },
    {
      userId: USER,
      requisitionId: req[0]!.id,
      providerAccountId: "ENC-LOAN",
      name: "Car loan",
      kind: "loan",
      isManual: true,
      balanceCents: -800_000,
      currency: "EUR",
    },
  ]);
}

beforeEach(seed);

describe("snapshotBalances", () => {
  it("snapshots once per account per day (idempotent), debts included", async () => {
    const first = await snapshotBalances(USER);
    expect(first).toBe(2);

    // Same day → no new rows.
    const second = await snapshotBalances(USER);
    expect(second).toBe(0);

    const rows = await fixture.db.select().from(balanceHistory);
    expect(rows.map((r) => r.balanceCents).sort((a, b) => a - b)).toEqual([-800_000, 50_000]);
  });

  it("snapshots again an account whose currency was edited the same day", async () => {
    await snapshotBalances(USER);
    const [edited] = await fixture.db.select({ id: accounts.id }).from(accounts).limit(1);
    await fixture.db.update(accounts).set({ currency: "USD" }).where(eq(accounts.id, edited!.id));
    expect(await snapshotBalances(USER)).toBe(1);
    expect(await snapshotBalances(USER)).toBe(0);
    const rows = await fixture.db
      .select({ currency: balanceHistory.currency })
      .from(balanceHistory)
      .where(eq(balanceHistory.accountId, edited!.id));
    expect(rows.map((r) => r.currency).sort()).toEqual(["EUR", "USD"]);

    // And once more when it goes back to the first one.
    await fixture.db.update(accounts).set({ currency: "EUR" }).where(eq(accounts.id, edited!.id));
    expect(await snapshotBalances(USER)).toBe(1);
    expect(await snapshotBalances(USER)).toBe(0);
  });
});
