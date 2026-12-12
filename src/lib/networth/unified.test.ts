import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, balanceHistory, institutions, investFxRates, requisitions, transactions, users } =
  await import("@/db/schema");
const { getAccountSeries } = await import("@/lib/accounts/account-series");
const { getNetWorthBreakdown, getUnifiedNetWorthSeries } = await import("./unified");

const USER = 1;
const NOW = new Date("2026-03-10T15:00:00Z");
let reqId = 0;

async function account(values: Partial<typeof accounts.$inferInsert> & { name: string }) {
  const [row] = await fixture.db
    .insert(accounts)
    .values({
      userId: USER,
      requisitionId: reqId,
      providerAccountId: `ENC-${values.name}`,
      ...values,
    })
    .returning({ id: accounts.id });
  return row?.id as number;
}

async function tx(
  accountId: number,
  day: string,
  amountCents: number,
  currency = "EUR",
  createdAt?: Date,
) {
  await fixture.db.insert(transactions).values({
    userId: USER,
    accountId,
    externalId: `${accountId}-${day}-${amountCents}-${Math.random()}`,
    bookingDate: new Date(`${day}T09:00:00Z`),
    amountCents,
    currency,
    createdAt,
    rawDescription: "test",
  });
}

beforeEach(async () => {
  for (const t of [
    "balance_history",
    "transactions",
    "invest_fx_rates",
    "accounts",
    "requisitions",
    "institutions",
    "users",
  ]) {
    await fixture.client.execute(`DELETE FROM ${t}`);
  }
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "salt" });
  const [inst] = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "I", name: "Bank", country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await fixture.db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst?.id as number,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "r",
    })
    .returning({ id: requisitions.id });
  reqId = req?.id as number;
  // Rates are only read from the table; never fetch them.
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getAccountSeries", () => {
  it("rebuilds each account's days from transactions, using snapshots where they exist", async () => {
    const main = await account({ name: "Main", balanceCents: 10_000 });
    const other = await account({ name: "Other", balanceCents: 500 });
    await tx(main, "2026-03-10", 2_000);
    await tx(main, "2026-03-09", -1_000);
    await fixture.db.insert(balanceHistory).values({
      userId: USER,
      accountId: main,
      balanceCents: 7_777,
      currency: "EUR",
      capturedAt: new Date("2026-03-08T20:00:00Z"),
    });

    const series = await getAccountSeries(USER, { days: 4, now: NOW });
    expect(series.get(main)?.points).toEqual([
      { date: "2026-03-07", balanceCents: 7_777, approximate: true }, // nothing booked on the 8th
      { date: "2026-03-08", balanceCents: 7_777, approximate: false },
      { date: "2026-03-09", balanceCents: 8_000, approximate: true },
      { date: "2026-03-10", balanceCents: 10_000, approximate: false },
    ]);
    expect(series.get(other)?.points.map((p) => p.balanceCents)).toEqual([500, 500, 500, 500]);
    expect((await getAccountSeries(USER, { days: 4, now: NOW, accountIds: [other] })).size).toBe(1);
    // Nothing recorded for "Other": only today is known.
    expect([series.get(main)?.knownFrom, series.get(other)?.knownFrom]).toEqual([
      "2026-03-08",
      "2026-03-10",
    ]);
  });
});

describe("getAccountSeries with records older than the window", () => {
  it("knows the balance from the window's first day", async () => {
    const old = await account({ name: "Old", balanceCents: 10_000 });
    const edited = await account({ name: "Edited", balanceCents: 500 });
    await tx(old, "2025-06-01", 10_000);
    await tx(edited, "2025-06-01", 10_000, "USD"); // says nothing about a euro balance
    const series = await getAccountSeries(USER, { days: 4, now: NOW });
    expect([series.get(old)?.knownFrom, series.get(edited)?.knownFrom]).toEqual([
      "2026-03-07",
      "2026-03-10",
    ]);
    // Edited's flat line is drawn, and said to be so.
    const worth = await getUnifiedNetWorthSeries(USER, { days: 4, now: NOW });
    expect([worth.knownFrom, worth.backfilled]).toEqual(["2026-03-07", true]);
    expect(worth.coveredFrom).toBe("2026-03-10");
  });

  it("has nothing to warn about when every account reaches back", async () => {
    const old = await account({ name: "Old", balanceCents: 10_000 });
    await tx(old, "2025-06-01", 10_000);
    const s = await getUnifiedNetWorthSeries(USER, { days: 4, now: NOW });
    expect([s.knownFrom, s.backfilled]).toEqual(["2026-03-07", false]);
    expect(s.coveredFrom).toBe("2026-03-07");
  });
});

describe("getAccountSeries with amounts in another currency", () => {
  it("skips snapshots and payments not in the account's currency", async () => {
    // Edited from EUR to USD: its EUR snapshot no longer applies.
    const acc = await account({ name: "Edited", balanceCents: 10_000, currency: "USD" });
    await fixture.db.insert(balanceHistory).values({
      userId: USER,
      accountId: acc,
      balanceCents: 99_999,
      currency: "EUR",
      capturedAt: new Date("2026-03-09T20:00:00Z"),
    });
    await tx(acc, "2026-03-10", 1_000, "USD");
    await tx(acc, "2026-03-10", -50_000, "GBP"); // not addable to a USD balance

    const s = (await getAccountSeries(USER, { days: 2, now: NOW })).get(acc);
    expect(s?.points).toEqual([
      { date: "2026-03-09", balanceCents: 9_000, approximate: true },
      { date: "2026-03-10", balanceCents: 10_000, approximate: false },
    ]);
    expect(s?.approximate).toBe(true);
    expect(s?.mixedCurrency).toBe(true);
  });

  it("trusts the series when a snapshot says the balance before the payment", async () => {
    const acc = await account({ name: "Abroad", balanceCents: 10_000, currency: "USD" });
    await fixture.db.insert(balanceHistory).values({
      userId: USER,
      accountId: acc,
      balanceCents: 60_000,
      currency: "USD",
      capturedAt: new Date("2026-03-09T20:00:00Z"),
    });
    await tx(acc, "2026-03-10", -50_000, "GBP");
    const series = async () => (await getAccountSeries(USER, { days: 3, now: NOW })).get(acc);
    expect((await series())?.mixedCurrency).toBe(false);
    // Booked ahead: no point is worked back through it.
    await tx(acc, "2026-03-13", -1_000, "GBP");
    expect((await series())?.mixedCurrency).toBe(false);
    // The day before has no snapshot: the 8th can't be known.
    await tx(acc, "2026-03-09", -1_000, "GBP");
    expect(await series()).toMatchObject({ mixedCurrency: true, reliableFrom: "2026-03-09" });
  });

  it("doesn't vouch for the days before a payment it can't work back", async () => {
    const acc = await account({ name: "Old", balanceCents: 10_000 });
    await tx(acc, "2025-06-01", 10_000);
    await tx(acc, "2026-03-09", -5_000, "GBP");
    const s = await getUnifiedNetWorthSeries(USER, { days: 4, now: NOW });
    expect([s.knownFrom, s.coveredFrom]).toEqual(["2026-03-07", "2026-03-09"]);
    expect(s.backfilled).toBe(false);
  });
});

describe("getAccountSeries with what can't be worked back", () => {
  it("doesn't trust days before foreign payments that cancel out", async () => {
    const acc = await account({ name: "Refunded", balanceCents: 10_000 });
    await tx(acc, "2025-06-01", 10_000);
    await tx(acc, "2026-03-09", -5_000, "GBP");
    await tx(acc, "2026-03-09", 5_000, "GBP");
    const s = (await getAccountSeries(USER, { days: 4, now: NOW })).get(acc);
    expect(s).toMatchObject({ mixedCurrency: true, reliableFrom: "2026-03-09" });
  });

  it("reverses only the bookings an intraday snapshot already held", async () => {
    // €10 to start with; €1 spent, the snapshot taken, then €2 more.
    const acc = await account({ name: "Intraday", balanceCents: 700 });
    await fixture.db.insert(balanceHistory).values({
      userId: USER,
      accountId: acc,
      balanceCents: 900,
      currency: "EUR",
      capturedAt: new Date("2026-03-09T12:00:00Z"),
    });
    await tx(acc, "2026-03-09", -100, "EUR", new Date("2026-03-09T10:00:00Z"));
    await tx(acc, "2026-03-09", -200, "EUR", new Date("2026-03-09T18:00:00Z"));
    const s = (await getAccountSeries(USER, { days: 3, now: NOW })).get(acc);
    expect(s?.points.map((p) => p.balanceCents)).toEqual([1_000, 900, 700]);
  });
});

describe("getUnifiedNetWorthSeries edges", () => {
  it("uses a rate from long before the window when there is no newer one", async () => {
    await account({ name: "Dollar", balanceCents: 20_000, currency: "USD" });
    await fixture.db.insert(investFxRates).values([
      { base: "EUR", quote: "USD", day: "2025-11-03", rate: 4 },
      { base: "EUR", quote: "USD", day: "2026-01-05", rate: 2 },
    ]);
    const s = await getUnifiedNetWorthSeries(USER, { days: 2, now: NOW });
    expect(s.points.map((p) => [p.netCents, p.complete])).toEqual([
      [10_000, true],
      [10_000, true],
    ]);
  });

  it("keeps to the window without bank accounts", async () => {
    const s = await getUnifiedNetWorthSeries(USER, {
      days: 2,
      now: NOW,
      portfolio: [
        { date: "2025-01-02", cents: 40_000 },
        { date: "2026-03-10", cents: 50_000 },
      ],
    });
    expect(s.points.map((p) => [p.date, p.netCents])).toEqual([
      ["2026-03-09", 40_000],
      ["2026-03-10", 50_000],
    ]);
  });

  it("converts to the portfolio's currency when the caller names it", async () => {
    await account({ name: "Dollar", balanceCents: 20_000, currency: "USD" });
    const opts = { days: 2, now: NOW, home: "USD" };
    const s = await getUnifiedNetWorthSeries(USER, opts);
    expect([s.currency, s.points.at(-1)?.netCents]).toEqual(["USD", 20_000]);
    const b = await getNetWorthBreakdown(USER, { portfolioCents: 5_000, home: "USD" });
    expect([b.currency, b.totalCents]).toEqual(["USD", 25_000]);
  });
});

describe("getUnifiedNetWorthSeries", () => {
  it("converts each day at that day's rate and adds the portfolio", async () => {
    await account({ name: "Euro", balanceCents: 100_000 });
    const usd = await account({ name: "Dollar", balanceCents: 20_000, currency: "USD" });
    await tx(usd, "2026-03-10", 10_000, "USD"); // $100 yesterday
    await fixture.db.insert(investFxRates).values([
      { base: "EUR", quote: "USD", day: "2026-03-09", rate: 2 },
      { base: "EUR", quote: "USD", day: "2026-03-10", rate: 1.25 },
    ]);

    const s = await getUnifiedNetWorthSeries(USER, {
      days: 3,
      now: NOW,
      portfolio: [{ date: "2026-03-09", cents: 50_000 }],
    });
    expect(s.currency).toBe("EUR");
    expect(s.approximate).toBe(true);
    expect(s.knownFrom).toBe("2026-03-09"); // the portfolio's first value
    expect(s.backfilled).toBe(true); // neither account has a record that day
    expect(s.points).toEqual([
      // No rate on or before the 8th: the dollars are left out.
      {
        date: "2026-03-08",
        netCents: 100_000,
        accountsCents: 100_000,
        portfolioCents: 0,
        complete: false,
      },
      {
        date: "2026-03-09",
        netCents: 155_000,
        accountsCents: 105_000,
        portfolioCents: 50_000,
        complete: true,
      },
      {
        date: "2026-03-10",
        netCents: 166_000,
        accountsCents: 116_000,
        portfolioCents: 50_000,
        complete: true,
      },
    ]);
  });
});

describe("getUnifiedNetWorthSeries with a portfolio older than the accounts' window", () => {
  it("leaves out the days before the window but keeps the portfolio's last value", async () => {
    await account({ name: "Euro", balanceCents: 100_000 });
    const s = await getUnifiedNetWorthSeries(USER, {
      days: 2,
      now: NOW,
      portfolio: [{ date: "2025-01-02", cents: 50_000 }],
    });
    expect(s.points.map((p) => [p.date, p.netCents])).toEqual([
      ["2026-03-09", 150_000],
      ["2026-03-10", 150_000],
    ]);
    expect(s.knownFrom).toBe("2026-03-09");
  });
});

describe("getNetWorthBreakdown", () => {
  it("lists visible accounts by line next to the portfolio", async () => {
    await account({ name: "Main", balanceCents: 200_000 });
    await account({ name: "Rainy day", balanceCents: 300_000, purpose: "emergency" });
    await account({ name: "Broker", kind: "investment", balanceCents: 400_000 });
    await account({ name: "Car loan", kind: "loan", balanceCents: -150_000 });
    await account({ name: "Empty shell", balanceCents: 0 }); // hidden: no balance, no transactions

    const b = await getNetWorthBreakdown(USER, { portfolioCents: 410_000 });
    expect(b.lines.map((l) => [l.key, l.cents])).toEqual([
      ["spending", 200_000],
      ["emergency", 300_000],
      ["investmentAccounts", 400_000],
      ["portfolio", 410_000],
      ["debts", -150_000],
    ]);
    expect(b.totalCents).toBe(1_160_000);
    expect([...b.accountHomeCents.values()].reduce<number>((s, c) => s + (c ?? 0), 0)).toBe(
      1_160_000 - 410_000,
    );
    expect(b.possibleDuplicate).toBe(true);
  });
});
