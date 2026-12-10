import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, institutions, investFxRates, requisitions, balanceHistory, users } = await import(
  "@/db/schema"
);
const { snapshotBalances, getNetWorthSeries } = await import("./history");

const USER = 1;

/**
 * A fresh user with a cash account and a car loan, and nothing else: every
 * test starts here and adds the snapshots and rates it reads, so each one
 * passes alone (`vitest -t`) as well as in the full file.
 */
async function seed(): Promise<{ accountId: number }> {
  for (const table of [
    "balance_history",
    "invest_fx_rates",
    "accounts",
    "requisitions",
    "institutions",
    "users",
  ]) {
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
  const created = await fixture.db
    .insert(accounts)
    .values([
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
    ])
    .returning({ id: accounts.id });
  return { accountId: created[0]!.id };
}

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** One snapshot row for the user's first account, at noon UTC on `day`. */
function snapshot(accountId: number, day: string, balanceCents: number, currency: string) {
  return {
    userId: USER,
    accountId,
    balanceCents,
    currency,
    capturedAt: new Date(`${day}T12:00:00Z`),
  };
}

let accountId = 0;
beforeEach(async () => {
  ({ accountId } = await seed());
});

describe("snapshotBalances + getNetWorthSeries", () => {
  it("snapshots once per account per day (idempotent) and nets liabilities", async () => {
    const first = await snapshotBalances(USER);
    expect(first).toBe(2);

    // Same day → no new rows.
    const second = await snapshotBalances(USER);
    expect(second).toBe(0);

    const rows = await fixture.db.select().from(balanceHistory);
    expect(rows).toHaveLength(2);

    const series = await getNetWorthSeries(USER, { days: 30 });
    expect(series.points).toHaveLength(1);
    // 50_000 (cash) + (−800_000) (loan) = −750_000
    expect(series.points[0]?.netCents).toBe(-750_000);
  });
});

describe("getNetWorthSeries with balances in another currency", () => {
  it("converts each day's foreign balances at that day's rate", async () => {
    await fixture.db.insert(investFxRates).values([
      { base: "EUR", quote: "USD", day: daysAgo(1), rate: 2 },
      { base: "EUR", quote: "USD", day: today(), rate: 1.25 },
    ]);
    await fixture.db
      .insert(balanceHistory)
      .values([
        snapshot(accountId, daysAgo(1), 100_000, "USD"),
        snapshot(accountId, today(), -750_000, "EUR"),
        snapshot(accountId, today(), 100_000, "USD"),
      ]);

    const series = await getNetWorthSeries(USER, { days: 30 });
    expect(series.currency).toBe("EUR");
    expect(series.points).toEqual([
      { date: daysAgo(1), netCents: 50_000, complete: true }, // $1,000 at 2.00
      { date: today(), netCents: -750_000 + 80_000, complete: true }, // $1,000 at 1.25
    ]);
  });

  it("marks a day incomplete when a foreign balance has no rate yet", async () => {
    // The only EUR→USD rate is from yesterday: five days ago has none.
    await fixture.db
      .insert(investFxRates)
      .values({ base: "EUR", quote: "USD", day: daysAgo(1), rate: 2 });
    await fixture.db
      .insert(balanceHistory)
      .values([
        snapshot(accountId, daysAgo(5), 100_000, "EUR"),
        snapshot(accountId, daysAgo(5), 100_000, "USD"),
        snapshot(accountId, today(), 100_000, "EUR"),
        snapshot(accountId, today(), 100_000, "USD"),
      ]);

    const series = await getNetWorthSeries(USER, { days: 30 });
    expect(series.points).toEqual([
      // The dollars are left out, and the day says so.
      { date: daysAgo(5), netCents: 100_000, complete: false },
      { date: today(), netCents: 150_000, complete: true }, // €1,000 + $1,000 at 2.00
    ]);
  });
});
