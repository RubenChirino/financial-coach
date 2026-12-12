import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { investFxRates, recurringSubscriptions, users } = await import("@/db/schema");
const { getActiveSubscriptionsTotals, getUpcomingRenewals, subscriptionsInHome } = await import(
  "./list"
);
type SubscriptionRow = import("./list").SubscriptionRow;

const USER = 1;
const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "salt" });
});

async function addSub(opts: {
  merchant: string;
  amountCents: number;
  frequencyDays: number;
  lastSeenDaysAgo: number;
  isActive?: boolean;
  currency?: string | null;
}) {
  await fixture.db.insert(recurringSubscriptions).values({
    userId: USER,
    merchantName: opts.merchant,
    averageAmountCents: opts.amountCents,
    frequencyDays: opts.frequencyDays,
    lastSeenAt: new Date(Date.now() - opts.lastSeenDaysAgo * DAY),
    isActive: opts.isActive ?? true,
    currency: opts.currency === undefined ? "EUR" : opts.currency,
  });
}

describe("getUpcomingRenewals", () => {
  it("projects the next charge a frequency ahead of last seen", async () => {
    // Monthly, last seen 25 days ago → next charge in ~5 days.
    await addSub({
      merchant: "Netflix",
      amountCents: 1199,
      frequencyDays: 30,
      lastSeenDaysAgo: 25,
    });

    const renewals = await getUpcomingRenewals(USER, { withinDays: 35 });
    expect(renewals).toHaveLength(1);
    expect(renewals[0]?.merchantName).toBe("Netflix");
    expect(renewals[0]?.daysUntil).toBeGreaterThanOrEqual(4);
    expect(renewals[0]?.daysUntil).toBeLessThanOrEqual(6);
  });

  it("lists every charge inside the window, a cycle apart", async () => {
    await addSub({ merchant: "Boxy", amountCents: 900, frequencyDays: 30, lastSeenDaysAgo: 25 });
    const renewals = await getUpcomingRenewals(USER, { withinDays: 95 });
    const boxy = renewals.find((r) => r.merchantName === "Boxy");
    const first = boxy?.nextChargeAt.getTime() ?? 0;
    expect(boxy?.chargesAt).toEqual([0, 30, 60, 90].map((d) => first + d * 86_400_000));
  });

  it("counts calendar days to a charge, and keeps its exact time for the axis", async () => {
    await addSub({ merchant: "Noon", amountCents: 900, frequencyDays: 30, lastSeenDaysAgo: 0 });
    const [sub] = (await getUpcomingRenewals(USER, { withinDays: 35 })).filter(
      (r) => r.merchantName === "Noon",
    );
    const charge = sub?.nextChargeAt.getTime() ?? 0;
    // 28 hours earlier is the day before or two before, never "48 hours".
    const now = new Date(charge - 28 * 3_600_000);
    const [seen] = (await getUpcomingRenewals(USER, { withinDays: 35, now })).filter(
      (r) => r.merchantName === "Noon",
    );
    const day = (ms: number) => Math.floor(ms / 86_400_000);
    expect(seen?.daysUntil).toBe(day(charge) - day(now.getTime()));
    expect(seen?.chargesAt[0]).toBe(charge);
  });

  it("keeps a charge booked at midnight due all day, then moves to the next", async () => {
    await addSub({ merchant: "Midnight", amountCents: 900, frequencyDays: 30, lastSeenDaysAgo: 0 });
    const midnight = Date.UTC(2026, 10, 12);
    await fixture.db
      .update(recurringSubscriptions)
      .set({ lastSeenAt: new Date(midnight) })
      .where(eq(recurringSubscriptions.merchantName, "Midnight"));
    const due = async (now: number) =>
      (await getUpcomingRenewals(USER, { withinDays: 35, now: new Date(now) })).find(
        (r) => r.merchantName === "Midnight",
      );
    const charge = midnight + 30 * DAY;
    const today = await due(charge + 18 * 3_600_000);
    expect([today?.daysUntil, today?.nextChargeAt.getTime()]).toEqual([0, charge]);
    const tomorrow = await due(charge + DAY);
    expect([tomorrow?.daysUntil, tomorrow?.nextChargeAt.getTime()]).toEqual([
      29,
      charge + 30 * DAY,
    ]);
  });

  it("excludes inactive subscriptions and those outside the window", async () => {
    // Inactive monthly sub.
    await addSub({
      merchant: "OldGym",
      amountCents: 3000,
      frequencyDays: 30,
      lastSeenDaysAgo: 10,
      isActive: false,
    });
    // Active yearly sub last seen recently → next charge ~355 days out (outside 35d).
    await addSub({
      merchant: "Domain",
      amountCents: 1500,
      frequencyDays: 365,
      lastSeenDaysAgo: 10,
    });

    const renewals = await getUpcomingRenewals(USER, { withinDays: 35 });
    const names = renewals.map((r) => r.merchantName);
    expect(names).not.toContain("OldGym");
    expect(names).not.toContain("Domain");
  });
});

describe("amounts in each subscription's currency", () => {
  // 1 EUR = 1.25 USD, so $1 = €0.80; no GBP rate. Home is EUR.
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rounds the monthly cost once", () => {
    const row = { averageAmountCents: 100, currency: "USD", frequencyDays: 7, isActive: true };
    const [s] = subscriptionsInHome([row as SubscriptionRow], { USD: 0.804 }, "EUR");
    // 80.4 cents a week: 345 a month, not the 343 of a rounded 80.
    expect([s?.homeAverageCents, s?.homeMonthlyCents]).toEqual([80, 345]);
  });

  it("counts a year by how often it is charged, not as 12 rounded months", () => {
    const year = (averageAmountCents: number, frequencyDays: number) => {
      const row = { averageAmountCents, currency: "EUR", frequencyDays, isActive: true };
      return subscriptionsInHome([row as SubscriptionRow], {}, "EUR")[0]?.homeYearlyCents;
    };
    expect([year(6_000, 365), year(1_000, 30), year(1_000, 90), year(100, 7)]).toEqual([
      6_000, 12_000, 4_000, 5_200,
    ]);
  });

  it("totals convert to the home currency and leave out a currency without a rate", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await fixture.client.execute("DELETE FROM recurring_subscriptions");
    await fixture.db.insert(investFxRates).values({
      base: "EUR",
      quote: "USD",
      day: new Date().toISOString().slice(0, 10),
      rate: 1.25,
    });
    await addSub({ merchant: "Gym", amountCents: 3_000, frequencyDays: 30, lastSeenDaysAgo: 5 });
    await addSub({
      merchant: "Cloudbox",
      amountCents: 1_000,
      frequencyDays: 30,
      lastSeenDaysAgo: 25,
      currency: "USD",
    });
    await addSub({
      merchant: "Teabox",
      amountCents: 500,
      frequencyDays: 30,
      lastSeenDaysAgo: 5,
      currency: "GBP",
    });
    // From before the currency column, its unit unknown: left out and counted.
    await addSub({
      merchant: "Oldrow",
      amountCents: 200,
      frequencyDays: 30,
      lastSeenDaysAgo: 5,
      currency: null,
    });

    // €30 + $10 (= €8); £5 and the unknown €?2 left out.
    expect(await getActiveSubscriptionsTotals(USER)).toEqual({
      activeCount: 4,
      monthlyTotalCents: 3_800,
      yearlyTotalCents: 45_600,
      unconverted: ["GBP"],
      unknownCurrency: 1,
    });

    const renewals = await getUpcomingRenewals(USER, { withinDays: 35 });
    expect(renewals.find((r) => r.merchantName === "Cloudbox")).toMatchObject({
      amountCents: 1_000,
      currency: "USD",
    });
    // Not passed off as home currency: nobody knows what it is in.
    expect(renewals.find((r) => r.merchantName === "Oldrow")?.currency).toBeNull();
  });
});
