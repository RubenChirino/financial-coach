import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const schema = await import("@/db/schema");
const { getGoalsReserve, getLiquidBalance, getSpendingStats, countLoans } = await import("./money");

const USER = 1;
const OTHER = 2;
let accountId = 0;

/** The middle of the month `offset` months from now (negative = past). */
function midMonth(offset: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 15, 12));
}

beforeAll(async () => {
  const d = fixture.db;
  await d.insert(schema.users).values([
    { id: USER, encryptionSalt: "a" },
    { id: OTHER, encryptionSalt: "b" },
  ]);
  const [inst] = await d
    .insert(schema.institutions)
    .values({ providerInstitutionId: "DEMO", name: "Demo", country: "ES" })
    .returning();
  const requisition = async (userId: number) => {
    const [r] = await d
      .insert(schema.requisitions)
      .values({
        userId,
        institutionId: inst!.id,
        provider: "demo",
        providerRequisitionId: `p-${userId}`,
        status: "linked",
        reference: `r-${userId}`,
      })
      .returning();
    return r!.id;
  };
  const reqId = await requisition(USER);
  const account = (over: Partial<typeof schema.accounts.$inferInsert>) => ({
    userId: USER,
    requisitionId: reqId,
    providerAccountId: "enc",
    name: "A",
    ...over,
  });
  const [main] = await d
    .insert(schema.accounts)
    .values([
      account({ balanceCents: 1_000_000, kind: "bank" }),
      account({ balanceCents: 50_000, kind: "cash" }),
      account({ balanceCents: 200_000, kind: "bank", currency: "USD" }),
      account({ balanceCents: 100_000, kind: "bank", currency: "XYZ" }),
      account({ balanceCents: 5_000_000, kind: "investment" }),
      account({ balanceCents: -800_000, kind: "loan" }),
    ])
    .returning();
  accountId = main!.id;
  await d.insert(schema.accounts).values({
    ...account({ balanceCents: 9_999_999 }),
    userId: OTHER,
    requisitionId: await requisition(OTHER),
  });
  await d.insert(schema.investFxRates).values({
    base: "EUR",
    quote: "USD",
    day: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10),
    rate: 1.25,
  });

  // Four complete months: income 3000/3000/3000/1000, spending 2000 each.
  let seq = 0;
  const tx = (date: Date, amountCents: number) => ({
    userId: USER,
    accountId,
    externalId: `t-${++seq}`,
    bookingDate: date,
    amountCents,
    rawDescription: "x",
  });
  const incomes = [300_000, 300_000, 300_000, 100_000];
  await d
    .insert(schema.transactions)
    .values(
      incomes.flatMap((income, i) => [
        tx(midMonth(-(i + 1)), income),
        tx(midMonth(-(i + 1)), -200_000),
      ]),
    );
  // This month's rows are left out: the month isn't over.
  await d.insert(schema.transactions).values(tx(midMonth(0), -999_999));

  const inMonths = (n: number) => new Date(Date.now() + n * 30 * 86_400_000);
  await d.insert(schema.goals).values([
    {
      userId: USER,
      title: "Car",
      targetCents: 1_200_000,
      savedCents: 300_000,
      deadline: inMonths(12),
    },
    { userId: USER, title: "House", targetCents: 6_000_000, deadline: inMonths(36) },
    { userId: USER, title: "Someday", targetCents: 500_000 },
    { userId: USER, title: "Late", targetCents: 100_000, deadline: inMonths(-2) },
  ]);
});

describe("money for sizing", () => {
  it("sums bank and cash accounts in the home currency, converting what it can", async () => {
    const liquid = await getLiquidBalance(USER, "EUR");
    // 10,000 + 500 + 2,000 USD / 1.25; the XYZ account can't be converted.
    expect(liquid).toMatchObject({
      cents: 1_000_000 + 50_000 + 160_000,
      accounts: 4,
      unconverted: 1,
    });
    expect(await countLoans(USER)).toBe(1);
    expect(await countLoans(OTHER)).toBe(0);
  });

  it("reads spending and income variability from complete months", async () => {
    const s = await getSpendingStats(USER);
    expect(s.monthsOfData).toBe(4);
    expect(s.avgMonthlyExpenseCents).toBe(200_000);
    expect(s.avgMonthlyIncomeCents).toBe(250_000);
    expect(s.monthlySurplusCents).toBe(100_000);
    expect(s.incomeCv).toBeCloseTo(86_602.54 / 250_000, 4);
  });

  it("reserves only goals due within 24 months, at their whole target", async () => {
    expect(await getGoalsReserve(USER)).toEqual({ cents: 1_200_000, count: 1 });
    expect(await getGoalsReserve(OTHER)).toEqual({ cents: 0, count: 0 });
  });
});
