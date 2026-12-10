import { describe, expect, it, vi } from "vitest";
import type { MonthSummary } from "@/lib/dashboard/summary";

const data = vi.hoisted(() => ({ months: {} as Record<number, MonthSummary> }));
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
  getActiveSubscriptionsTotals: async () => ({ activeCount: 0, monthlyTotalCents: 0 }),
  listRecurringSubscriptions: async () => [],
  monthlyEquivalentCents: () => 0,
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
