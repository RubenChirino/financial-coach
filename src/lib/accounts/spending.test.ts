import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, categories, institutions, investFxRates, requisitions, transactions, users } =
  await import("@/db/schema");
const { emergencyMonths, getDailyCumulativeSpend, getMoneyFlow, getTopMerchants } = await import(
  "./spending"
);
const { latestDataMonthOffset } = await import("@/lib/transactions/latest-month");

const USER = 1;
const NOW = new Date("2026-03-04T12:00:00Z");
const today = new Date().toISOString().slice(0, 10);
let accountId = 0;
let housing = 0;

async function tx(
  day: string,
  amountCents: number,
  extra: Partial<typeof transactions.$inferInsert> = {},
) {
  await fixture.db.insert(transactions).values({
    userId: USER,
    accountId,
    externalId: `${day}-${amountCents}-${Math.random()}`,
    bookingDate: new Date(`${day}T09:00:00Z`),
    amountCents,
    currency: "EUR",
    rawDescription: "test",
    ...extra,
  });
}

beforeEach(async () => {
  for (const t of [
    "transactions",
    "invest_fx_rates",
    "accounts",
    "requisitions",
    "institutions",
    "users",
    "categories",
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
  const [acc] = await fixture.db
    .insert(accounts)
    .values({
      userId: USER,
      requisitionId: req?.id as number,
      providerAccountId: "ENC-A",
      name: "Main",
    })
    .returning({ id: accounts.id });
  accountId = acc?.id as number;
  const [cat] = await fixture.db
    .insert(categories)
    .values({ slug: "housing", nameEs: "Vivienda", nameEn: "Housing", icon: "Home", color: "#000" })
    .returning({ id: categories.id });
  housing = cat?.id as number;
  await fixture.db
    .insert(investFxRates)
    .values({ base: "EUR", quote: "USD", day: today, rate: 1.25 });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getDailyCumulativeSpend", () => {
  it("runs this month's spending up to today, in the home currency, without transfers", async () => {
    await tx("2026-03-01", -1_000);
    await tx("2026-03-03", -2_500, { currency: "USD" }); // $25 → €20
    await tx("2026-03-03", 9_000); // income: not spending
    await tx("2026-03-02", -7_000, { transferGroupId: "t1" }); // own transfer
    await tx("2026-02-28", -400);

    const now = await getDailyCumulativeSpend(USER, 0, NOW);
    expect(now).toEqual({
      month: "2026-03",
      currency: "EUR",
      daysInMonth: 31,
      cumulative: [1_000, 1_000, 3_000, 3_000],
      unconverted: [],
    });
    const last = await getDailyCumulativeSpend(USER, -1, NOW);
    expect(last.daysInMonth).toBe(28);
    expect(last.cumulative).toHaveLength(28);
    expect(last.cumulative.at(-1)).toBe(400);
  });
});

describe("getTopMerchants", () => {
  it("ranks merchants by converted spend and counts their payments", async () => {
    await tx("2026-03-01", -1_000, { merchantName: "Café" });
    await tx("2026-03-02", -1_500, { merchantName: "Café", currency: "USD" }); // €12
    await tx("2026-03-02", -3_000, { merchantName: "Market" });
    await tx("2026-03-02", -9_999); // no merchant

    const { merchants } = await getTopMerchants(USER, { now: NOW });
    expect(merchants).toEqual([
      { merchant: "Market", cents: 3_000, count: 1 },
      { merchant: "Café", cents: 2_200, count: 2 },
    ]);
    expect((await getTopMerchants(USER, { now: NOW, limit: 1 })).merchants).toHaveLength(1);
  });

  it("counts the payments it has no exchange rate for", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    await tx("2026-03-01", -1_000, { merchantName: "Café" });
    await tx("2026-03-02", -900, { merchantName: "Café", currency: "JPY" });
    await tx("2026-03-02", -900, { merchantName: "Kiosk", currency: "JPY" });
    const { merchants, unconverted } = await getTopMerchants(USER, { now: NOW });
    expect(merchants).toEqual([{ merchant: "Café", cents: 1_000, count: 2 }]);
    expect(unconverted).toEqual(["JPY"]);
    vi.unstubAllGlobals();
  });
});

describe("getMoneyFlow", () => {
  it("flows income by payer into spending by category and savings", async () => {
    await tx("2026-03-01", 200_000, { merchantName: "ACME" });
    await tx("2026-03-02", -80_000, { categoryId: housing });
    await tx("2026-03-02", -5_000);
    await tx("2026-03-03", -50_000, { transferGroupId: "t" });

    const flow = await getMoneyFlow(USER, {
      now: NOW,
      locale: "en",
      labels: {
        hub: "Income",
        other: "Other",
        saved: "Saved",
        drawdown: "From savings",
        uncategorized: "Uncategorized",
        unknownPayer: "Other income",
      },
    });
    expect(flow.currency).toBe("EUR");
    expect(flow.nodes.map((n) => [n.label, n.cents])).toEqual([
      ["ACME", 200_000],
      ["Income", 200_000],
      ["Housing", 80_000],
      ["Uncategorized", 5_000],
      ["Saved", 115_000],
    ]);
  });
});

describe("latestDataMonthOffset", () => {
  it("anchors to the latest month with transactions", async () => {
    expect(await latestDataMonthOffset(USER, NOW)).toBe(0);
    await tx("2025-12-20", -100);
    expect(await latestDataMonthOffset(USER, NOW)).toBe(-3);
  });
});

describe("emergencyMonths", () => {
  it("divides the emergency money by the monthly spend", () => {
    expect(emergencyMonths(600_000, 200_000)).toBe(3);
    expect(emergencyMonths(-5, 200_000)).toBe(0);
    expect(emergencyMonths(600_000, 0)).toBeNull();
  });
});
