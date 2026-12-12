import { describe, expect, it, vi } from "vitest";
import type { MonthSummary } from "@/lib/dashboard/summary";
import type { SubscriptionInHome } from "@/lib/recurring/list";

const data = vi.hoisted(() => ({
  months: {} as Record<number, MonthSummary>,
  subs: [] as SubscriptionInHome[],
  subsTotals: { activeCount: 0, monthlyTotalCents: 0, unconverted: [], unknownCurrency: 0 } as {
    activeCount: number;
    monthlyTotalCents: number;
    unconverted: string[];
    unknownCurrency: number;
  },
}));
vi.mock("@/lib/dashboard/summary", () => ({
  getAccountsTotal: async () => ({
    totalCents: 0,
    currency: "EUR",
    accountCount: 1,
    unconverted: 0,
  }),
  getMonthSummary: async (_userId: number, offset: number) => data.months[offset],
  getNeedsReviewCount: async () => 0,
  getTopCategoriesThisMonth: async () => [{ slug: "travel", nameEn: "Travel", spentCents: 50_000 }],
}));
vi.mock("@/lib/recurring/list", () => ({
  getActiveSubscriptionsTotals: async () => ({
    activeCount: 0,
    monthlyTotalCents: 0,
    unconverted: [],
    unknownCurrency: 0,
  }),
  isCompleteTotal: (t: { unconverted: string[]; unknownCurrency: number }) =>
    t.unconverted.length === 0 && t.unknownCurrency === 0,
  listSubscriptionsInHome: async () => ({ home: "EUR", rows: data.subs }),
  subscriptionsTotalsOf: () => data.subsTotals,
}));
vi.mock("@/lib/transactions/list", () => ({ getTransactionStats: async () => ({ count: 50 }) }));
const { buildDigest } = await import("./digest");

// Each string is its own key, so the test reads which one was picked.
const strings = new Proxy({} as Parameters<typeof buildDigest>[1], {
  get: (_target, key) => String(key),
});
const fmt = (cents: number) => `€${cents / 100}`;
const month = (
  incomeCents: number,
  expenseCents: number,
  unconverted: string[] = [],
): MonthSummary => ({
  month: "2026-03",
  incomeCents,
  expenseCents,
  netCents: incomeCents + expenseCents,
  txCount: 10,
  currency: "EUR",
  unconverted,
});

describe("buildDigest with amounts in a currency that has no rate", () => {
  it("claims a saving and a spending trend only from complete months", async () => {
    data.months = { 0: month(300_000, -200_000), [-1]: month(300_000, -100_000) };
    const complete = await buildDigest(1, strings, fmt);
    expect(complete.headline).toBe("headlineSaving");
    expect(complete.items.map((i) => i.key)).toContain("top-cat-trend");
  });

  it("uses a neutral headline while this month is incomplete", async () => {
    data.months = { 0: month(300_000, -10_000, ["GBP"]), [-1]: month(300_000, -100_000) };
    const digest = await buildDigest(1, strings, fmt);
    expect(digest.headline).toBe("headlineIncomplete");
  });

  it("makes no spending trend claim against an incomplete month", async () => {
    // Last month's GBP spending is missing, so this month only looks higher.
    data.months = { 0: month(300_000, -200_000), [-1]: month(300_000, -100_000, ["GBP"]) };
    const digest = await buildDigest(1, strings, fmt);
    expect(digest.headline).toBe("headlineSaving");
    expect(digest.items.map((i) => i.key)).not.toContain("top-cat-trend");
  });
});

describe("buildDigest with a subscription that can't be converted", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // `months` charges apart: a quarterly one costs three times its monthly figure.
  const sub = (
    homeAverageCents: number | null,
    lastSeenDaysAgo: number,
    months = 1,
  ): SubscriptionInHome => ({
    id: 1,
    merchantName: "Teabox",
    averageAmountCents: 1_000 * months,
    currency: homeAverageCents === null ? "GBP" : "EUR",
    homeAverageCents,
    homeMonthlyCents: homeAverageCents === null ? null : homeAverageCents / months,
    homeYearlyCents: homeAverageCents === null ? null : (homeAverageCents / months) * 12,
    frequencyDays: 30 * months,
    lastSeenAt: new Date(Date.now() - lastSeenDaysAgo * DAY),
    isActive: true,
    categoryId: null,
    categoryNameEs: null,
    categoryNameEn: null,
    categoryColor: null,
    categoryIcon: null,
  });

  it("shows the monthly cost and potential savings only when every one converts", async () => {
    data.months = { 0: month(300_000, -100_000), [-1]: month(300_000, -100_000) };
    // A stale quarterly charge: €30 each time, €10 a month. The saving is the latter.
    data.subs = [sub(3_000, 100, 3), sub(2_000, 5), sub(500, 5)];
    data.subsTotals = {
      activeCount: 3,
      monthlyTotalCents: 3_500,
      unconverted: [],
      unknownCurrency: 0,
    };
    const complete = await buildDigest(1, strings, fmt);
    expect(complete.items.map((i) => i.key)).toContain("subs");
    expect(complete.stats.find((st) => st.key === "savings")?.value).toBe("€10/mo");

    // A stale £10 subscription with no rate: no total, no savings figure.
    data.subs = [sub(null, 90), sub(2_000, 5), sub(500, 5)];
    data.subsTotals = {
      activeCount: 3,
      monthlyTotalCents: 2_500,
      unconverted: ["GBP"],
      unknownCurrency: 0,
    };
    const partial = await buildDigest(1, strings, fmt);
    expect(partial.items.map((i) => i.key)).not.toContain("subs");
    expect(partial.stats.find((st) => st.key === "savings")?.value).toBe("—");
  });
});
