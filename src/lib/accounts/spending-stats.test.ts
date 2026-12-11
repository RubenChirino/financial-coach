import { describe, expect, it, vi } from "vitest";
import type { MonthSummary } from "@/lib/dashboard/summary";

// `spending.ts` imports the client, which would open the app's own database.
vi.mock("@/db/client", () => ({ db: {}, client: {} }));
const summaries = vi.hoisted(() => ({ months: [] as MonthSummary[] }));
vi.mock("@/lib/dashboard/summary", () => ({
  getMonthSummaries: async () => summaries.months,
}));
const { getSpendingStats } = await import("./spending");

const month = (
  label: string,
  incomeCents: number,
  expenseCents: number,
  unconverted: string[] = [],
): MonthSummary => ({
  month: label,
  incomeCents,
  expenseCents,
  netCents: incomeCents + expenseCents,
  txCount: 3,
  currency: "EUR",
  unconverted,
});

describe("getSpendingStats", () => {
  it("counts only months whose amounts could all be converted", async () => {
    summaries.months = [
      month("2026-01", 200_000, -150_000),
      // Spending in GBP with no rate: its totals read €0 spent. Not evidence.
      month("2026-02", 200_000, 0, ["GBP"]),
      month("2026-03", 200_000, -170_000),
      { ...month("2026-04", 0, 0), txCount: 0 },
    ];
    expect(await getSpendingStats(1)).toMatchObject({
      monthsOfData: 2,
      monthsUnconverted: 1,
      avgMonthlyExpenseCents: 160_000,
      avgMonthlyIncomeCents: 200_000,
      monthlySurplusCents: 40_000,
    });
  });

  it("has no data when every month is incomplete", async () => {
    summaries.months = [month("2026-01", 200_000, 0, ["GBP"])];
    expect(await getSpendingStats(1)).toMatchObject({
      monthsOfData: 0,
      monthsUnconverted: 1,
      monthlySurplusCents: 0,
    });
  });
});
