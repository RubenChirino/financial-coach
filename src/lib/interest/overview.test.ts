import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const schema = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { accountsWithRateHistory } = await import("./rates");
const { getInterestSummary, getInterestViews } = await import("./overview");
const { dailyRate } = await import("./accrual");

const USER = 1;
const NOW = new Date("2026-12-12T10:00:00Z");
const at = (day: string) => new Date(`${day}T00:00:00Z`);
let requisitionId = 0;

async function account(balanceCents: number, rates: [day: string, bps: number | null][]) {
  const [row] = await fixture.db
    .insert(schema.accounts)
    .values({
      userId: USER,
      requisitionId,
      providerAccountId: "ENC",
      name: "Pot",
      kind: "cash",
      isManual: true,
      balanceCents,
      currency: "EUR",
    })
    .returning({ id: schema.accounts.id });
  const accountId = row!.id;
  await fixture.db.insert(schema.accountInterestRates).values(
    rates.map(([day, rateBps]) => ({
      userId: USER,
      accountId,
      rateBps,
      effectiveFrom: at(day),
    })),
  );
  return accountId;
}

const snapshot = (accountId: number, day: string, balanceCents: number, currency: string) =>
  fixture.db
    .insert(schema.balanceHistory)
    .values({ userId: USER, accountId, balanceCents, currency, capturedAt: at(day) });

beforeEach(async () => {
  await fixture.client.executeMultiple(`
    DELETE FROM balance_history; DELETE FROM account_interest_rates; DELETE FROM accounts;
    DELETE FROM requisitions; DELETE FROM institutions; DELETE FROM users;
  `);
  await fixture.db.insert(schema.users).values({ id: USER, encryptionSalt: "a" });
  const [inst] = await fixture.db
    .insert(schema.institutions)
    .values({ providerInstitutionId: "X", name: "Manual", country: "ES" })
    .returning({ id: schema.institutions.id });
  const [req] = await fixture.db
    .insert(schema.requisitions)
    .values({
      userId: USER,
      institutionId: inst!.id,
      providerRequisitionId: "ENC",
      reference: "r",
    })
    .returning({ id: schema.requisitions.id });
  requisitionId = req!.id;
});

describe("getInterestViews", () => {
  it("doesn't count days before a currency change with the new balance", async () => {
    const id = await account(1_000_000, [["2026-12-01", 200]]);
    await snapshot(id, "2026-12-01", 1_000_000, "EUR");
    const before = (await getInterestViews(USER, { now: NOW })).get(id)!;
    expect(before).toMatchObject({ currency: "EUR", since: "2026-12-01", partial: false });

    await fixture.db
      .update(schema.accounts)
      .set({ currency: "USD", balanceCents: 2_000_000 })
      .where(eq(schema.accounts.id, id));
    await snapshot(id, "2026-12-10", 2_000_000, "USD");
    const after = (await getInterestViews(USER, { now: NOW })).get(id)!;
    expect(after).toMatchObject({ currency: "USD", since: "2026-12-10", partial: true });
    // The 10th, 11th and 12th only.
    expect(after.totalEarnedCents).toBe(Math.round(3 * 2_000_000 * dailyRate(200)));
  });

  it("doesn't count the days spent in another currency after changing back", async () => {
    const id = await account(1_000_000, [["2026-12-01", 200]]);
    await snapshot(id, "2026-12-01", 1_000_000, "EUR");
    await snapshot(id, "2026-12-04", 2_000_000, "USD");
    // Back in euros, not recorded again yet: only today is known.
    const unrecorded = (await getInterestViews(USER, { now: NOW })).get(id)!;
    expect(unrecorded).toMatchObject({ currency: "EUR", since: "2026-12-12", partial: true });

    await snapshot(id, "2026-12-11", 1_000_000, "EUR");
    const view = (await getInterestViews(USER, { now: NOW })).get(id)!;
    expect(view).toMatchObject({ currency: "EUR", since: "2026-12-11", partial: true });
    // The 11th and 12th only.
    expect(view.totalEarnedCents).toBe(Math.round(2 * 1_000_000 * dailyRate(200)));
  });

  it("has a view for exactly the accounts listed as having a history", async () => {
    const cleared = await account(1_000_000, [
      ["2026-12-01", 200],
      ["2026-12-05", null],
    ]);
    const [plain] = await fixture.db
      .insert(schema.accounts)
      .values({ userId: USER, requisitionId, providerAccountId: "ENC", name: "Plain" })
      .returning({ id: schema.accounts.id });
    const views = await getInterestViews(USER, { now: NOW });
    expect([...views.keys()]).toEqual([cleared]);
    expect(await accountsWithRateHistory(USER)).toEqual(new Set([cleared]));
    expect(views.has(plain!.id)).toBe(false);
  });
});

describe("getInterestSummary", () => {
  it("leaves out an account the app doesn't list, which couldn't be opened", async () => {
    const empty = await account(0, [["2026-12-01", 200]]);
    expect(await getInterestSummary(USER, "EUR", { now: NOW })).toBeNull();
    const held = await account(1_000_000, [["2026-12-01", 300]]);
    const summary = await getInterestSummary(USER, "EUR", { now: NOW });
    expect(summary?.accounts.map((a) => a.id)).toEqual([held]);
    expect(summary?.accounts.map((a) => a.id)).not.toContain(empty);
  });

  it("ignores a rate left on an account that no longer holds money", async () => {
    const id = await account(1_000_000, [["2026-12-01", 200]]);
    await fixture.db
      .update(schema.accounts)
      .set({ kind: "property" })
      .where(eq(schema.accounts.id, id));
    expect(await getInterestSummary(USER, "EUR", { now: NOW })).toBeNull();
  });

  it("adds up the money earning interest by purpose, at its average rate", async () => {
    await account(3_000_000, [["2026-12-01", 300]]);
    await account(1_000_000, [["2026-12-01", 100]]);
    const summary = await getInterestSummary(USER, "EUR", { now: NOW });
    expect(summary?.byPurpose).toEqual([
      { purpose: "spending", balanceCents: 4_000_000, rateBps: 250 },
    ]);
  });
});
