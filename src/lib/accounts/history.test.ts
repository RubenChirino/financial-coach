import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, institutions, investFxRates, requisitions, balanceHistory, users } = await import(
  "@/db/schema"
);
const { snapshotBalances, getNetWorthSeries } = await import("./history");

const USER = 1;

async function seed() {
  // balance_history.user_id is a CREATE-TABLE foreign key (enforced), so a real
  // user row must exist.
  await fixture.db.insert(users).values({ encryptionSalt: "salt" });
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

describe("snapshotBalances + getNetWorthSeries", () => {
  it("snapshots once per account per day (idempotent) and nets liabilities", async () => {
    await seed();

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
    // Reuses the user, account and snapshot rows above (−€7,500.00 today).
    const [acc] = await fixture.db.select({ id: accounts.id }).from(accounts);
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await fixture.db.insert(investFxRates).values([
      { base: "EUR", quote: "USD", day: yesterday, rate: 2 },
      { base: "EUR", quote: "USD", day: today, rate: 1.25 },
    ]);
    await fixture.db.insert(balanceHistory).values([
      {
        userId: USER,
        accountId: acc!.id,
        balanceCents: 100_000,
        currency: "USD",
        capturedAt: new Date(`${yesterday}T12:00:00Z`),
      },
      { userId: USER, accountId: acc!.id, balanceCents: 100_000, currency: "USD" },
    ]);

    const series = await getNetWorthSeries(USER, { days: 30 });
    expect(series.currency).toBe("EUR");
    expect(series.points).toEqual([
      { date: yesterday, netCents: 50_000, complete: true }, // $1,000 at 2.00
      { date: today, netCents: -750_000 + 80_000, complete: true }, // $1,000 at 1.25
    ]);
  });

  it("marks a day incomplete when a foreign balance has no rate yet", async () => {
    // Reuses the rows above; the only EUR→USD rates start yesterday.
    const [acc] = await fixture.db.select({ id: accounts.id }).from(accounts);
    const earlier = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    await fixture.db.insert(balanceHistory).values([
      {
        userId: USER,
        accountId: acc!.id,
        balanceCents: 100_000,
        currency: "EUR",
        capturedAt: new Date(`${earlier}T12:00:00Z`),
      },
      {
        userId: USER,
        accountId: acc!.id,
        balanceCents: 100_000,
        currency: "USD",
        capturedAt: new Date(`${earlier}T12:00:00Z`),
      },
    ]);

    const series = await getNetWorthSeries(USER, { days: 30 });
    expect(series.points.find((p) => p.date === earlier)).toEqual({
      date: earlier,
      netCents: 100_000, // the dollars are left out…
      complete: false, // …and the day says so
    });
    expect(series.points.filter((p) => p.date !== earlier).every((p) => p.complete)).toBe(true);
  });
});
