import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const schema = await import("@/db/schema");
const { getGoalsReserve, getLiquidBalance, getSpendingStats, sizingSettingsOf } = await import(
  "./money"
);
const { getDebtPlan, loadDebts } = await import("@/lib/debts/data");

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
      account({ balanceCents: 50_000, kind: "cash", purpose: "emergency" }),
      account({ balanceCents: 200_000, kind: "bank", currency: "USD" }),
      account({ balanceCents: 100_000, kind: "bank", currency: "XYZ" }),
      account({ balanceCents: 5_000_000, kind: "investment" }),
      account({ balanceCents: -800_000, kind: "loan" }),
      account({
        balanceCents: -300_000,
        kind: "loan",
        name: "Card",
        debtRateBps: 2_000,
        debtMinPaymentCents: 10_000,
      }),
      account({ balanceCents: -1_000_000, kind: "loan", currency: "XYZ" }),
      account({ balanceCents: 0, kind: "loan", name: "Paid off" }),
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
    // Unset reads as day-to-day spending.
    expect(liquid.byPurpose).toEqual({
      spending: 1_000_000 + 160_000,
      emergency: 50_000,
      savings: 0,
    });
  });

  it("reads debts as positive amounts owed, skipping paid-off ones", async () => {
    const { debts, unconverted } = await loadDebts(USER, "EUR");
    expect(unconverted).toBe(1);
    expect(debts.map((d) => [d.balanceCents, d.rateBps, d.expensive])).toEqual([
      [800_000, null, true],
      [300_000, 2_000, true],
    ]);
    expect((await loadDebts(OTHER, "EUR")).debts).toEqual([]);
  });

  it("plans the debts at half the surplus, or the user's own amount", async () => {
    const plan = await getDebtPlan(USER, { home: "EUR" });
    expect(plan).toMatchObject({
      totalCents: 1_100_000,
      expensiveCents: 1_100_000,
      chosenCents: null,
      suggestion: { cents: 50_000, minimumsCents: 10_000, source: "surplus" },
    });
    // An unknown rate counts as the highest: the loan without one goes before the 20% card.
    expect(plan.plan?.debts.map((d) => d.id)).toEqual(plan.debts.map((d) => d.id));
    await fixture.db
      .update(schema.users)
      .set({ debtPlanMonthlyCents: 120_000 })
      .where(eq(schema.users.id, USER));
    const own = await getDebtPlan(USER, { home: "EUR" });
    expect(own.chosenCents).toBe(120_000);
    expect(own.plan?.monthlyCents).toBe(120_000);
    expect(own.plan?.months).toBeLessThan(plan.plan?.months ?? 0);
    await fixture.db
      .update(schema.users)
      .set({ debtPlanMonthlyCents: null })
      .where(eq(schema.users.id, USER));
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
    expect(await getGoalsReserve(USER, "EUR")).toEqual({
      cents: 1_200_000,
      count: 1,
      unconverted: 0,
    });
    expect(await getGoalsReserve(OTHER, "EUR")).toEqual({ cents: 0, count: 0, unconverted: 0 });
  });

  it("reserves a goal at what it is worth at home, and counts the ones it can't", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const day = new Date().toISOString().slice(0, 10);
    await fixture.db
      .insert(schema.investFxRates)
      .values({ base: "EUR", quote: "CHF", day, rate: 0.8 });
    const deadline = new Date(Date.now() + 100 * 86_400_000);
    await fixture.db.insert(schema.goals).values([
      { userId: OTHER, title: "Alps", targetCents: 80_000, currency: "CHF", deadline },
      { userId: OTHER, title: "Asado", targetCents: 80_000, currency: "ARS", deadline },
    ]);
    expect(await getGoalsReserve(OTHER, "EUR")).toEqual({
      cents: 100_000,
      count: 1,
      unconverted: 1,
    });
    await fixture.db.delete(schema.goals).where(eq(schema.goals.userId, OTHER));
    vi.unstubAllGlobals();
  });
});

describe("sizingSettingsOf", () => {
  const row = {
    emergencyMonthsOverride: 4,
    maxDeployBps: 5_000,
    monthlyContributionBps: null,
    monthlyExpenseOverrideCents: 180_000,
    monthlyIncomeOverrideCents: 250_000,
    deployFixedCents: 400_000,
    monthlyContributionFixedCents: null,
    moneyOverridesCurrency: "USD",
  } as typeof schema.investSettings.$inferSelect;

  it("passes typed spending and income in the currency they were typed in", () => {
    expect(sizingSettingsOf(row, "USD")).toEqual({
      emergencyMonthsOverride: 4,
      maxDeployBps: 5_000,
      monthlyContributionBps: null,
      monthlyExpenseOverrideCents: 180_000,
      monthlyIncomeOverrideCents: 250_000,
      deployFixedCents: 400_000,
      contributionFixedCents: null,
    });
  });

  it("drops them after a home-currency change, and defaults everything without a row", () => {
    expect(sizingSettingsOf(row, "EUR")).toMatchObject({
      emergencyMonthsOverride: 4,
      monthlyExpenseOverrideCents: null,
      monthlyIncomeOverrideCents: null,
      deployFixedCents: null,
    });
    expect(sizingSettingsOf(null, "EUR")).toEqual({
      emergencyMonthsOverride: null,
      maxDeployBps: null,
      monthlyContributionBps: null,
      monthlyExpenseOverrideCents: null,
      monthlyIncomeOverrideCents: null,
      deployFixedCents: null,
      contributionFixedCents: null,
    });
  });
});
