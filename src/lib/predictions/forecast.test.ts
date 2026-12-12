import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const {
  accounts,
  budgets,
  categories,
  goals,
  institutions,
  investFxRates,
  recurringSubscriptions,
  requisitions,
  transactions,
  users,
} = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { getSpendingForecast, isCompleteForecast, summarizeForecast } = await import("./forecast");
const { buildOpportunities, projectGoal, savingsTotal } = await import(
  "@/lib/opportunities/opportunities"
);

// Home is EUR. 1 EUR = 1.25 USD, so $1 = €0.80; no GBP rate is stored.
const USER = 1;
const APRIL_15 = new Date("2026-04-15T12:00:00Z");

let accountId = 0;
let tx = 0;

async function add(
  cents: number,
  currency: string,
  date: Date,
  merchantName: string,
): Promise<void> {
  await fixture.db.insert(transactions).values({
    userId: USER,
    accountId,
    externalId: `tx-${tx++}`,
    bookingDate: date,
    amountCents: cents,
    currency,
    merchantName,
    rawDescription: merchantName,
    needsReview: false,
  });
}

function sub(merchantName: string, averageAmountCents: number, currency: string | null) {
  return {
    userId: USER,
    merchantName,
    seriesKey: `-${merchantName.toLowerCase()}`,
    averageAmountCents,
    currency,
    frequencyDays: 30,
    lastSeenAt: new Date("2026-03-20T12:00:00Z"),
  };
}

beforeAll(async () => {
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "s1" });
  const [inst] = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "BANK", name: "Bank", country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await fixture.db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst!.id,
      providerRequisitionId: "enc",
      status: "linked",
      reference: "ref",
    })
    .returning({ id: requisitions.id });
  const [acc] = await fixture.db
    .insert(accounts)
    .values({ userId: USER, requisitionId: req!.id, providerAccountId: "enc", name: "Everyday" })
    .returning({ id: accounts.id });
  accountId = acc!.id;
});

// Every case starts from the same data and rates: one that syncs a rate or
// adds a charge can't change what another one reads.
beforeEach(async () => {
  await fixture.db.delete(transactions);
  await fixture.db.delete(recurringSubscriptions);
  await fixture.db.delete(goals);
  await fixture.db.delete(investFxRates);
  await fixture.db
    .insert(investFxRates)
    .values({ base: "EUR", quote: "USD", day: "2026-04-14", rate: 1.25 });

  // January to March, the same every month, in euros and dollars.
  for (const month of [0, 1, 2]) {
    const day = (d: number) => new Date(Date.UTC(2026, month, d, 12));
    await add(200_000, "EUR", day(1), "Payroll"); // €2,000
    await add(50_000, "USD", day(5), "Gigco"); // $500 = €400
    await add(-20_000, "EUR", day(10), "Grocer"); // €200
    await add(-10_000, "USD", day(12), "Diner"); // $100 = €80
    await add(-3_000, "EUR", day(15), "Gym"); // €30, recurring
    await add(-1_000, "USD", day(20), "Cloudbox"); // $10 = €8, recurring
  }
  await fixture.db
    .insert(recurringSubscriptions)
    .values([sub("Gym", 3_000, "EUR"), sub("Cloudbox", 1_000, "USD")]);
  await fixture.db.insert(goals).values({ userId: USER, title: "Trip", targetCents: 500_000 });
});

const offline = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function secondAccount(providerAccountId: string) {
  const [first] = await fixture.db.select().from(accounts).where(eq(accounts.id, accountId));
  const [row] = await fixture.db
    .insert(accounts)
    .values({
      userId: USER,
      requisitionId: first!.requisitionId,
      providerAccountId,
      name: providerAccountId,
    })
    .returning({ id: accounts.id });
  return row!.id;
}

const onAccount = (id: number, externalId: string, cents: number, at: string, merchant: string) =>
  fixture.db.insert(transactions).values({
    userId: USER,
    accountId: id,
    externalId,
    bookingDate: new Date(at),
    amountCents: cents,
    currency: "EUR",
    merchantName: merchant,
    rawDescription: merchant,
    needsReview: false,
  });

describe("getSpendingForecast", () => {
  it("works in the home currency, converting each currency's sums", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();

    const f = await getSpendingForecast({ userId: USER, horizonMonths: 3 });
    // Labelled with the home currency, not the largest code among the
    // transactions (which would read "USD").
    expect(f.currency).toBe("EUR");
    expect(f.unconverted).toEqual([]);
    expect(f.unknownCurrencySubscriptions).toBe(0);
    expect(isCompleteForecast(f)).toBe(true);

    // €2,000 + €400 in; €200 + €80 + €30 + €8 out. Raw cents would read
    // 250,000 in and 34,000 out.
    expect(f.inputs.history).toEqual(
      ["2026-01", "2026-02", "2026-03"].map((month) => ({
        month,
        incomeCents: 240_000,
        expenseCents: 31_800,
        netCents: 208_200,
      })),
    );
    expect(f.inputs.avgMonthlyIncomeCents).toBe(240_000);
    expect(f.inputs.avgMonthlyExpenseCents).toBe(31_800);
    // Recurring: Gym €30 + Cloudbox $10 = €8.
    expect(f.inputs.recurringMonthlyOutCents).toBe(3_800);
    expect(f.inputs.recurringSubscriptions).toEqual([
      { merchant: "Gym", monthlyEquivCents: 3_000, frequencyDays: 30 },
      { merchant: "Cloudbox", monthlyEquivCents: 800, frequencyDays: 30 },
    ]);
    // Habitual: Grocer €200 + Diner $100 = €80; recurring merchants left out.
    expect(f.inputs.habitualMerchants.map((h) => [h.merchant, h.monthlyMedianCents])).toEqual([
      ["Grocer", 20_000],
      ["Diner", 8_000],
    ]);
    expect(f.inputs.habitualIncomes.map((h) => [h.source, h.monthlyMedianCents])).toEqual([
      ["Payroll", 200_000],
      ["Gigco", 40_000],
    ]);
    expect(f.inputs.variableMonthlyExpenseCents).toBe(0);
    expect(f.months.map((m) => m.month)).toEqual(["2026-05", "2026-06", "2026-07"]);
    expect(f.months[0]).toMatchObject({
      projectedIncomeCents: 240_000,
      projectedExpenseCents: 31_800,
      projectedNetCents: 208_200,
    });
    expect(f.cumulativeNetCents).toBe(3 * 208_200);

    const summary = summarizeForecast(f);
    expect(summary.projectedMonthlyNet).toBe(2_082);
    expect(summary).not.toHaveProperty("unconverted");
    expect(summary).not.toHaveProperty("unknownCurrencySubscriptions");

    const { currency, outlook, forecastGaps } = await buildOpportunities(USER);
    expect(currency).toBe("EUR");
    expect(forecastGaps).toEqual({ missingRate: false, unknownCurrency: false });
    expect(outlook.map((o) => o.kind)).toEqual([
      "savings_runway",
      "goal_projection",
      "emergency_gap",
    ]);
    expect(outlook[0]).toMatchObject({ months: 3, totalCents: 3 * 208_200 });
    expect(outlook[2]).toMatchObject({
      threeMonthsCents: 3 * 31_800,
      sixMonthsCents: 6 * 31_800,
    });
  });

  it("leaves out a currency without a rate, and says the forecast is incomplete", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    // A pound charge in March, a pound subscription and one whose unit is unknown.
    await add(-5_000, "GBP", new Date(Date.UTC(2026, 2, 25, 12)), "Pub");
    await fixture.db
      .insert(recurringSubscriptions)
      .values([sub("Teabox", 900, "GBP"), sub("Oldrow", 700, null)]);

    const f = await getSpendingForecast({ userId: USER, horizonMonths: 3 });
    expect(f.currency).toBe("EUR");
    expect(f.unconverted).toEqual(["GBP"]);
    expect(f.unknownCurrencySubscriptions).toBe(1);
    expect(isCompleteForecast(f)).toBe(false);
    // Nothing is added in mixed units: the figures are what could be converted.
    expect(f.inputs.history.at(-1)).toEqual({
      month: "2026-03",
      incomeCents: 240_000,
      expenseCents: 31_800,
      netCents: 208_200,
    });
    expect(f.inputs.recurringMonthlyOutCents).toBe(3_800);
    expect(f.inputs.recurringSubscriptions.map((s) => s.merchant)).toEqual(["Gym", "Cloudbox"]);
    expect(f.months[0]?.projectedNetCents).toBe(208_200);

    expect(summarizeForecast(f)).toMatchObject({
      unconverted: ["GBP"],
      unknownCurrencySubscriptions: 1,
    });

    // The opportunities built on the forecast are held back, and the page is told why.
    const { outlook, forecastGaps } = await buildOpportunities(USER);
    expect(forecastGaps).toEqual({ missingRate: true, unknownCurrency: true });
    expect(outlook).toEqual([]);
  });

  it("projects a goal from its own currency, and names one it can't convert", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    await fixture.db.delete(goals);
    const one = { userId: USER, emoji: "🎯" };
    await fixture.db.insert(goals).values([
      // $5,205 is €4,164: two months of €2,082 left over, not three.
      { ...one, title: "Dollars", targetCents: 520_500, currency: "USD" },
      { ...one, title: "Pounds", targetCents: 10_000, currency: "GBP" },
      { ...one, title: "Done", targetCents: 100, savedCents: 100, currency: "ARS" },
    ]);
    const { outlook, goalsUnconverted } = await buildOpportunities(USER);
    const projected = outlook.filter((o) => o.kind === "goal_projection");
    expect(projected.map((o) => [o.goal.title, o.projection])).toEqual([
      ["Dollars", { reaches: true, by: new Date("2026-06-01T00:00:00Z"), monthlyCents: 208_200 }],
    ]);
    expect(goalsUnconverted).toEqual(["GBP"]);
  });

  it("holds the projections back when only an exchange rate is missing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    await add(-5_000, "GBP", new Date(Date.UTC(2026, 2, 25, 12)), "Pub");

    const f = await getSpendingForecast({ userId: USER, horizonMonths: 3 });
    expect([f.unconverted, f.unknownCurrencySubscriptions]).toEqual([["GBP"], 0]);
    expect(isCompleteForecast(f)).toBe(false);
    const { outlook, forecastGaps } = await buildOpportunities(USER);
    expect(forecastGaps).toEqual({ missingRate: true, unknownCurrency: false });
    expect(outlook).toEqual([]);
  });

  it("holds the projections back when only a charge's currency is unknown", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    await fixture.db.insert(recurringSubscriptions).values(sub("Oldrow", 700, null));

    const f = await getSpendingForecast({ userId: USER, horizonMonths: 3 });
    expect([f.unconverted, f.unknownCurrencySubscriptions]).toEqual([[], 1]);
    expect(isCompleteForecast(f)).toBe(false);
    const { outlook, forecastGaps } = await buildOpportunities(USER);
    expect(forecastGaps).toEqual({ missingRate: false, unknownCurrency: true });
    expect(outlook).toEqual([]);
  });

  it("counts recurring deposits once, and says when one has no rate", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const deposit = (name: string, cents: number, currency: string) => ({
      ...sub(name, -cents, currency),
      seriesKey: `+${name.toLowerCase()}`,
    });
    await fixture.db.insert(recurringSubscriptions).values(deposit("Payroll", 200_000, "EUR"));
    // Money spent at the payer is not its deposits.
    for (const month of [0, 1, 2]) {
      await add(-5_000, "EUR", new Date(Date.UTC(2026, month, 18, 12)), "Payroll");
    }
    const f = await getSpendingForecast({ userId: USER });
    expect(f.inputs.recurringInflows.map((r) => [r.source, r.monthlyEquivCents])).toEqual([
      ["Payroll", 200_000],
    ]);
    expect(f.inputs.habitualIncomes.map((h) => h.source)).toEqual(["Gigco"]);
    expect(f.inputs.habitualMerchants.map((h) => h.merchant)).toContain("Payroll");
    expect(f.months[0]?.projectedIncomeCents).toBe(240_000);

    // A quarterly pound deposit, not paid in the last three months.
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...deposit("Trust", 90_000, "GBP"), frequencyDays: 90 });
    expect((await getSpendingForecast({ userId: USER })).unconverted).toEqual(["GBP"]);
  });

  it("keeps a deposit that rounds to nothing a month out of the payments", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...sub("Tinyco", -1, "EUR"), seriesKey: "+tinyco", frequencyDays: 90 });
    const f = await getSpendingForecast({ userId: USER });
    expect(f.inputs.recurringSubscriptions.map((r) => r.merchant)).not.toContain("Tinyco");
  });

  it("only treats a merchant as recurring in its series' currency", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    await fixture.db.insert(recurringSubscriptions).values(sub("Grocer", 900, "GBP"));
    const f = await getSpendingForecast({ userId: USER });
    expect(f.unconverted).toEqual(["GBP"]);
    expect(f.inputs.habitualMerchants.map((h) => h.merchant)).toEqual(["Grocer", "Diner"]);
  });

  it("takes only the selected account's recurring charges", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [first] = await fixture.db.select().from(accounts).where(eq(accounts.id, accountId));
    const [other] = await fixture.db
      .insert(accounts)
      .values({
        userId: USER,
        requisitionId: first!.requisitionId,
        providerAccountId: "enc-other",
        name: "Other",
      })
      .returning({ id: accounts.id });
    // Gym moved to the other account; Oldrow, of unknown currency, is paid there.
    await fixture.db.insert(recurringSubscriptions).values(sub("Oldrow", 700, null));
    for (const merchantName of ["GYM", "Oldrow"]) {
      await fixture.db.insert(transactions).values({
        userId: USER,
        accountId: other!.id,
        externalId: `other-${merchantName}`,
        bookingDate: new Date(Date.UTC(2026, 2, 28, 12)),
        // Each one's own amount: a payment far from it isn't one of its charges.
        amountCents: merchantName === "GYM" ? -3_000 : -700,
        currency: "EUR",
        merchantName,
        rawDescription: merchantName,
        needsReview: false,
      });
    }
    // Nor does one later payment to it in another currency.
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId: other!.id,
      externalId: "other-pounds",
      bookingDate: new Date(Date.UTC(2026, 3, 9, 12)),
      amountCents: -800,
      currency: "GBP",
      merchantName: "Cloudbox",
      rawDescription: "Cloudbox",
      needsReview: false,
    });
    // A later transfer between accounts doesn't move Cloudbox.
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId: other!.id,
      externalId: "other-transfer",
      bookingDate: new Date(Date.UTC(2026, 3, 10, 12)),
      amountCents: -999,
      // Cloudbox's own currency, so only the transfer rule keeps it here.
      currency: "USD",
      merchantName: "Cloudbox",
      rawDescription: "Cloudbox",
      transferGroupId: "own-accounts",
      needsReview: false,
    });
    const of = async (id?: number) => {
      const f = await getSpendingForecast({ userId: USER, accountId: id });
      return [
        f.inputs.recurringSubscriptions.map((r) => r.merchant),
        f.unknownCurrencySubscriptions,
      ];
    };
    expect(await of(accountId)).toEqual([["Cloudbox"], 0]);
    expect(await of(other!.id)).toEqual([["Gym"], 1]);
    expect(await of()).toEqual([["Gym", "Cloudbox"], 1]);
  });

  it("doesn't move a charge for a small purchase from the same merchant", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [first] = await fixture.db.select().from(accounts).where(eq(accounts.id, accountId));
    const [other] = await fixture.db
      .insert(accounts)
      .values({
        userId: USER,
        requisitionId: first!.requisitionId,
        providerAccountId: "enc-shop",
        name: "Card",
      })
      .returning({ id: accounts.id });
    // A €1 drink at the gym, paid with the other card after March's fee.
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId: other!.id,
      externalId: "gym-drink",
      bookingDate: new Date(Date.UTC(2026, 3, 2, 12)),
      amountCents: -100,
      currency: "EUR",
      merchantName: "Gym",
      rawDescription: "Gym",
      needsReview: false,
    });
    const merchants = async (id: number) =>
      (
        await getSpendingForecast({ userId: USER, accountId: id })
      ).inputs.recurringSubscriptions.map((r) => r.merchant);
    expect(await merchants(accountId)).toContain("Gym");
    expect(await merchants(other!.id)).not.toContain("Gym");
  });

  it("keeps a series on its account when no payment is near its average", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    // A kept series rebuilt from €10 and €30 charges: its €20 average matches neither.
    await fixture.db.insert(recurringSubscriptions).values(sub("Spread", 2_000, "EUR"));
    await add(-1_000, "EUR", new Date(Date.UTC(2026, 1, 20, 12)), "Spread");
    await add(-3_000, "EUR", new Date(Date.UTC(2026, 2, 20, 12)), "Spread");
    const forecast = await getSpendingForecast({ userId: USER, accountId });
    expect(forecast.inputs.recurringSubscriptions.map((r) => r.merchant)).toContain("Spread");
  });

  it("doesn't hand a spread-out series to another account for an unrelated purchase", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [first] = await fixture.db.select().from(accounts).where(eq(accounts.id, accountId));
    const [other] = await fixture.db
      .insert(accounts)
      .values({
        userId: USER,
        requisitionId: first!.requisitionId,
        providerAccountId: "enc-spread-card",
        name: "Spread card",
      })
      .returning({ id: accounts.id });
    await fixture.db.insert(recurringSubscriptions).values(sub("Lumpy", 2_000, "EUR"));
    await add(-1_000, "EUR", new Date(Date.UTC(2026, 1, 20, 12)), "Lumpy");
    await add(-3_000, "EUR", new Date(Date.UTC(2026, 2, 20, 12)), "Lumpy");
    // A later €1 purchase from the same merchant, on another card.
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId: other!.id,
      externalId: "lumpy-snack",
      bookingDate: new Date(Date.UTC(2026, 3, 2, 12)),
      amountCents: -100,
      currency: "EUR",
      merchantName: "Lumpy",
      rawDescription: "Lumpy",
      needsReview: false,
    });
    const merchants = async (id: number) =>
      (
        await getSpendingForecast({ userId: USER, accountId: id })
      ).inputs.recurringSubscriptions.map((r) => r.merchant);
    expect(await merchants(accountId)).toContain("Lumpy");
    expect(await merchants(other!.id)).not.toContain("Lumpy");
  });

  it("keeps a spread-out series when a later same-day payment of its amount hides its charge", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    // Averages €20 from €10 and €30; its last charge was €30 at noon on
    // March 20. Another €30 that evening, same account, is grouped with it.
    await fixture.db.insert(recurringSubscriptions).values(sub("Echo", 2_000, "EUR"));
    await add(-1_000, "EUR", new Date(Date.UTC(2026, 1, 20, 12)), "Echo");
    await add(-3_000, "EUR", new Date("2026-03-20T12:00:00Z"), "Echo");
    await add(-3_000, "EUR", new Date("2026-03-20T18:00:00Z"), "Echo");
    const { inputs } = await getSpendingForecast({ userId: USER, accountId });
    expect(inputs.recurringSubscriptions.map((r) => r.merchant)).toContain("Echo");
  });

  it("doesn't take a same-day purchase on another card for a spread-out series' charge", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [first] = await fixture.db.select().from(accounts).where(eq(accounts.id, accountId));
    const [other] = await fixture.db
      .insert(accounts)
      .values({
        userId: USER,
        requisitionId: first!.requisitionId,
        providerAccountId: "enc-sameday-card",
        name: "Same-day card",
      })
      .returning({ id: accounts.id });
    // The series' last charge was €30 at noon on March 20 (its lastSeenAt).
    await fixture.db.insert(recurringSubscriptions).values(sub("Twinbox", 2_000, "EUR"));
    await add(-1_000, "EUR", new Date(Date.UTC(2026, 1, 20, 12)), "Twinbox");
    await add(-3_000, "EUR", new Date("2026-03-20T12:00:00Z"), "Twinbox");
    // A €1 purchase from the same merchant that evening, on another card.
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId: other!.id,
      externalId: "twinbox-evening",
      bookingDate: new Date("2026-03-20T18:00:00Z"),
      amountCents: -100,
      currency: "EUR",
      merchantName: "Twinbox",
      rawDescription: "Twinbox",
      needsReview: false,
    });
    const merchants = async (id: number) =>
      (
        await getSpendingForecast({ userId: USER, accountId: id })
      ).inputs.recurringSubscriptions.map((r) => r.merchant);
    expect(await merchants(accountId)).toContain("Twinbox");
    expect(await merchants(other!.id)).not.toContain("Twinbox");
  });

  it("doesn't project a paycheck that moved on the account it left", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [first] = await fixture.db.select().from(accounts).where(eq(accounts.id, accountId));
    const [other] = await fixture.db
      .insert(accounts)
      .values({
        userId: USER,
        requisitionId: first!.requisitionId,
        providerAccountId: "enc-payroll",
        name: "Payroll account",
      })
      .returning({ id: accounts.id });
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...sub("Payroll", -200_000, "EUR"), seriesKey: "+payroll" });
    // January to March on Everyday, April on the new account.
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId: other!.id,
      externalId: "payroll-april",
      bookingDate: new Date(Date.UTC(2026, 3, 1, 12)),
      amountCents: 200_000,
      currency: "EUR",
      merchantName: "Payroll",
      rawDescription: "Payroll",
      needsReview: false,
    });
    const income = async (id: number) =>
      (await getSpendingForecast({ userId: USER, accountId: id })).months[0]?.projectedIncomeCents;

    expect(await income(other!.id)).toBe(200_000);
    // Everyday keeps Gigco's €400, not the paycheck again.
    expect(await income(accountId)).toBe(40_000);
    // Nor through the fallback, once nothing else is detected there.
    await fixture.db.delete(transactions).where(eq(transactions.merchantName, "Gigco"));
    expect(await income(accountId)).toBe(0);
  });

  it("doesn't project a moved deposit whose amounts are near no average", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const other = await secondAccount("enc-spread-income");
    // €100 and €300 on Everyday, then €1,000 on the other: they average €466.67.
    const last = "2026-03-05T12:00:00Z";
    await onAccount(accountId, "fees-1", 10_000, "2026-01-05T12:00:00Z", "Fees");
    await onAccount(accountId, "fees-2", 30_000, "2026-02-05T12:00:00Z", "Fees");
    await onAccount(other, "fees-3", 100_000, last, "Fees");
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...sub("Fees", -46_667, "EUR"), seriesKey: "+fees", lastSeenAt: new Date(last) });
    const sources = async (id: number) =>
      (await getSpendingForecast({ userId: USER, accountId: id })).inputs.habitualIncomes.map(
        (h) => h.source,
      );
    expect(await sources(accountId)).not.toContain("Fees");
    // With another payment among them, the average no longer says which are its own.
    await onAccount(accountId, "fees-other", 500, "2026-02-20T12:00:00Z", "Fees");
    expect(await sources(accountId)).toContain("Fees");
  });

  it("keeps an account's own deposits between a moved series' amounts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const other = await secondAccount("enc-between-income");
    // €100 on Everyday, then €300 and €1,000 on the other: they average €466.67.
    const last = "2026-01-15T12:00:00Z";
    await onAccount(accountId, "fees-1", 10_000, "2026-01-05T12:00:00Z", "Fees");
    await onAccount(other, "fees-2", 30_000, "2026-01-10T12:00:00Z", "Fees");
    await onAccount(other, "fees-3", 100_000, last, "Fees");
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...sub("Fees", -46_667, "EUR"), seriesKey: "+fees", lastSeenAt: new Date(last) });
    // Everyday's own €200 a month is near none of them.
    await onAccount(accountId, "own-1", 20_000, "2026-02-10T12:00:00Z", "Fees");
    await onAccount(accountId, "own-2", 20_000, "2026-03-10T12:00:00Z", "Fees");
    const { inputs } = await getSpendingForecast({ userId: USER, accountId });
    expect(inputs.habitualIncomes.find((h) => h.source === "Fees")?.monthlyMedianCents).toBe(
      20_000,
    );
  });

  it("doesn't project a moved paycheck from months older than the usual window", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Everyday's last activity is January to March; nothing from April on.
    vi.setSystemTime(new Date("2026-08-15T12:00:00Z"));
    offline();
    const other = await secondAccount("enc-older");
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...sub("Payroll", -200_000, "EUR"), seriesKey: "+payroll" });
    await onAccount(other, "payroll-august", 200_000, "2026-08-01T12:00:00Z", "Payroll");
    const forecast = await getSpendingForecast({ userId: USER, accountId });
    expect(forecast.inputs.history.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    // Gigco's €400 is still what a month there brought.
    expect(forecast.months[0]?.projectedIncomeCents).toBe(40_000);
  });

  it("keeps an account's own purchases from a merchant billed on another", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const other = await secondAccount("enc-snacks");
    // The €30 Gym fee is Everyday's. The other card buys €10 there each month.
    for (const month of ["01", "02", "03"]) {
      await onAccount(other, `gym-snack-${month}`, -1_000, `2026-${month}-18T12:00:00Z`, "Gym");
    }
    const forecast = await getSpendingForecast({ userId: USER, accountId: other });
    expect(forecast.inputs.recurringSubscriptions).toEqual([]);
    expect(forecast.months[0]?.projectedExpenseCents).toBe(1_000);
  });

  it("gives a series to no account when two could have paid its last charge", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const other = await secondAccount("enc-ambiguous");
    // €10, €30 and €100 average €46.67, near none; imports date rows at midnight.
    const at = "2026-03-20T00:00:00Z";
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...sub("Vague", 4_667, "EUR"), lastSeenAt: new Date(at) });
    await add(-1_000, "EUR", new Date("2026-02-20T00:00:00Z"), "Vague");
    await add(-3_000, "EUR", new Date(at), "Vague");
    await onAccount(other, "vague-100", -10_000, at, "Vague");
    const has = async (id?: number) =>
      (
        await getSpendingForecast({ userId: USER, accountId: id })
      ).inputs.recurringSubscriptions.some((r) => r.merchant === "Vague");
    expect([await has(), await has(accountId), await has(other)]).toEqual([true, false, false]);
  });

  it("doesn't take a series of unknown currency as a paycheck that moved", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [first] = await fixture.db.select().from(accounts).where(eq(accounts.id, accountId));
    const [other] = await fixture.db
      .insert(accounts)
      .values({
        userId: USER,
        requisitionId: first!.requisitionId,
        providerAccountId: "enc-usd",
        name: "Dollar account",
      })
      .returning({ id: accounts.id });
    // A legacy series with no currency; its latest payment, in USD, is on the
    // other account. Everyday's EUR paychecks didn't go anywhere.
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...sub("Payroll", -200_000, null), seriesKey: "+payroll" });
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId: other!.id,
      externalId: "payroll-usd",
      bookingDate: new Date(Date.UTC(2026, 3, 1, 12)),
      amountCents: 150_000,
      currency: "USD",
      merchantName: "Payroll",
      rawDescription: "Payroll",
      needsReview: false,
    });
    const income = async (id: number) =>
      (await getSpendingForecast({ userId: USER, accountId: id })).months[0]?.projectedIncomeCents;
    // Its paycheck and Gigco's €400, as before the other account existed.
    expect(await income(accountId)).toBe(240_000);
  });

  it("finds overlapping subscriptions, and counts each category's saving once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [tv] = await fixture.db
      .insert(categories)
      .values({ slug: "tv", nameEs: "Tele", nameEn: "TV", icon: "x", color: "#000" })
      .returning({ id: categories.id });
    const inTv = (name: string, cents: number) => ({
      ...sub(name, cents, "EUR"),
      categoryId: tv!.id,
    });
    await fixture.db.insert(recurringSubscriptions).values([inTv("A", 1_500), inTv("B", 900)]);
    const { savings, upToCents, upToPartial } = await buildOpportunities(USER);
    expect(savings).toEqual([
      {
        kind: "subscription_overlap",
        categoryId: tv!.id,
        category: { nameEn: "TV", nameEs: "Tele" },
        count: 2,
        monthlyCents: 900,
        partial: false,
      },
    ]);
    expect(upToCents).toBe(900);
    expect(upToPartial).toBe(false);

    // A third one in pounds, with no rate: not compared, and the total says so.
    await fixture.db
      .insert(recurringSubscriptions)
      .values({ ...inTv("C", 700), currency: "GBP", seriesKey: "-c-gbp" });
    const partial = await buildOpportunities(USER);
    expect(partial.savings[0]).toMatchObject({ count: 2, monthlyCents: 900, partial: true });
    expect(partial.upToPartial).toBe(true);
    await fixture.db
      .delete(recurringSubscriptions)
      .where(eq(recurringSubscriptions.merchantName, "C"));

    const over = { categoryId: tv!.id, category: { nameEn: "TV", nameEs: "Tele" }, pct: 5 };
    expect(
      savingsTotal([
        ...savings,
        { ...over, kind: "category_overspend", atLeast: false, monthlyCents: 400 },
        { ...over, kind: "category_overspend", atLeast: false, monthlyCents: 50, categoryId: -1 },
      ]),
    ).toBe(950);
  });

  it("says the overspend is a minimum when some spending has no rate", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    const [pubs] = await fixture.db
      .insert(categories)
      .values({ slug: "pubs", nameEs: "Bares", nameEn: "Pubs", icon: "x", color: "#000" })
      .returning({ id: categories.id });
    await fixture.db
      .insert(budgets)
      .values({ userId: USER, categoryId: pubs!.id, monthlyCents: 10_000 });
    const spend = async (cents: number, currency: string) => {
      await add(cents, currency, new Date(Date.UTC(2026, 3, 5, 12)), "Pub");
      await fixture.db
        .update(transactions)
        .set({ categoryId: pubs!.id })
        .where(eq(transactions.merchantName, "Pub"));
    };
    const overspend = async () =>
      (await buildOpportunities(USER)).savings
        .filter((s) => s.kind === "category_overspend")
        .map((s) => [s.category.nameEs, s.pct, s.monthlyCents, s.atLeast]);

    await spend(-12_000, "EUR"); // €120 of €100
    expect(await overspend()).toEqual([["Bares", 20, 2_000, false]]);
    // The forecast ignores the current month, so it can't catch this one.
    await spend(-10_000, "GBP");
    expect((await buildOpportunities(USER)).forecastGaps.missingRate).toBe(false);
    expect(await overspend()).toEqual([["Bares", 20, 2_000, true]]);
  });

  it("doesn't count a month with nothing convertible as a month without money", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    await fixture.db.delete(transactions);
    for (const month of [0, 1, 2]) {
      await add(-8_000, "GBP", new Date(Date.UTC(2026, month, 26, 12)), "Chippy");
    }
    // Pounds only: no history to forecast from, rather than three months at zero.
    const none = await getSpendingForecast({ userId: USER, horizonMonths: 3 });
    expect(none.inputs.history).toEqual([]);
    expect(none.inputs.trailingMonths).toBe(0);
    expect(none.confidence).toBe("low");
    expect(none.unconverted).toEqual(["GBP"]);

    // Euros in March too: that month counts alone, at what could be converted.
    await add(-30_000, "EUR", new Date(Date.UTC(2026, 2, 3, 12)), "Grocer");
    const march = await getSpendingForecast({ userId: USER, horizonMonths: 3 });
    expect(march.inputs.history.map((m) => [m.month, m.expenseCents])).toEqual([
      ["2026-03", 30_000],
    ]);
    expect(march.inputs.avgMonthlyExpenseCents).toBe(30_000);
    expect(march.unconverted).toEqual(["GBP"]);
  });

  it("counts a party's month only when some of it converts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    offline();
    // Pounds every month at one merchant: no rate, so no habitual amount for it.
    for (const month of [0, 1]) {
      await add(-8_000, "GBP", new Date(Date.UTC(2026, month, 26, 12)), "Chippy");
    }
    const f = await getSpendingForecast({ userId: USER, horizonMonths: 3 });
    expect(f.inputs.habitualMerchants.map((h) => h.merchant)).toEqual(["Grocer", "Diner"]);
    expect(f.unconverted).toEqual(["GBP"]);
  });

  it("converts subscriptions and transactions on one rate snapshot, from one sync", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(APRIL_15);
    const SNAP = 2;
    await fixture.db.insert(users).values({ id: SNAP, encryptionSalt: "s2" });
    const [inst] = await fixture.db.select({ id: institutions.id }).from(institutions).limit(1);
    const [req] = await fixture.db
      .insert(requisitions)
      .values({
        userId: SNAP,
        institutionId: inst!.id,
        providerRequisitionId: "enc2",
        status: "linked",
        reference: "ref2",
      })
      .returning({ id: requisitions.id });
    const [acc] = await fixture.db
      .insert(accounts)
      .values({ userId: SNAP, requisitionId: req!.id, providerAccountId: "enc2", name: "Abroad" })
      .returning({ id: accounts.id });
    // Pounds in every month, a subscription in francs: neither has a stored rate.
    for (const month of [0, 1, 2]) {
      await fixture.db.insert(transactions).values({
        userId: SNAP,
        accountId: acc!.id,
        externalId: `snap-${month}`,
        bookingDate: new Date(Date.UTC(2026, month, 1, 12)),
        amountCents: 100_000,
        currency: "GBP",
        merchantName: "Salary",
        rawDescription: "Salary",
        needsReview: false,
      });
    }
    await fixture.db.insert(recurringSubscriptions).values({
      ...sub("Swissbox", 1_000, "CHF"),
      userId: SNAP,
    });
    // The ECB answers with both rates: 1 EUR = 0.8 GBP = 2 CHF.
    const csv = [
      "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,TITLE_COMPL",
      "EXR.D.CHF.EUR.SP00.A,D,CHF,EUR,SP00,A,2026-04-14,2,x",
      "EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,2026-04-14,0.8,x",
    ].join("\n");
    const fetchMock = vi.fn(
      async (_url: string | URL | Request) =>
        new Response(csv, { status: 200, headers: { "content-type": "text/csv" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const f = await getSpendingForecast({ userId: SNAP, horizonMonths: 3 });
    // One sync asks for every currency the forecast needs, subscriptions' included.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("CHF+GBP");
    expect(f.unconverted).toEqual([]);
    expect(isCompleteForecast(f)).toBe(true);
    // £1,000 = €1,250 a month; 10 francs = €5 a month.
    expect(f.inputs.avgMonthlyIncomeCents).toBe(125_000);
    expect(f.inputs.recurringMonthlyOutCents).toBe(500);
  });
});

describe("projectGoal", () => {
  const APRIL = new Date("2026-04-15T12:00:00Z");
  const goal = (leftCents: number, deadline: string | null) => ({
    id: 1,
    title: "Trip",
    emoji: "✈️",
    targetCents: leftCents,
    savedCents: 0,
    deadline: deadline ? new Date(`${deadline}T00:00:00Z`) : null,
  });
  const projection = (o: ReturnType<typeof projectGoal>) =>
    o?.kind === "goal_projection" ? o.projection : undefined;

  it("checks a deadline on the schedule it dates completion with", () => {
    // €140 at €100 a month needs two months: June 1, after a May 29 deadline.
    expect(projection(projectGoal(goal(14_000, "2026-05-29"), 10_000, APRIL))).toEqual({
      reaches: false,
      deadline: new Date("2026-05-29T00:00:00Z"),
      monthlyCents: 4_000,
    });
    expect(projection(projectGoal(goal(14_000, "2026-06-03"), 10_000, APRIL))).toMatchObject({
      reaches: true,
      by: new Date("2026-06-01T00:00:00Z"),
    });
  });

  it("is all short when no month starts before the deadline", () => {
    expect(projection(projectGoal(goal(14_000, "2026-04-28"), 10_000, APRIL))).toMatchObject({
      reaches: false,
      monthlyCents: 14_000,
    });
  });

  it("gives no date more than fifty years away", () => {
    expect(projection(projectGoal(goal(5_000_000, null), 1, APRIL))).toMatchObject({
      reaches: true,
      by: null,
    });
  });
});
