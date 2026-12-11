import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { investFxRates, recurringSubscriptions, users } = await import("@/db/schema");
const { getActiveSubscriptionsTotals, getUpcomingRenewals } = await import("./list");

const USER = 1;
const DAY = 24 * 60 * 60 * 1000;

async function seedUser() {
  await fixture.db.insert(users).values({ encryptionSalt: "salt" });
}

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
    await seedUser();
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
      unconverted: ["GBP"],
      unknownCurrency: 1,
    });

    const renewals = await getUpcomingRenewals(USER, { withinDays: 35 });
    expect(renewals.find((r) => r.merchantName === "Cloudbox")).toMatchObject({
      amountCents: 1_000,
      currency: "USD",
    });
    // Still listed, but its amount is never passed off as home currency.
    expect(renewals.find((r) => r.merchantName === "Oldrow")).toMatchObject({ currency: null });
  });
});
