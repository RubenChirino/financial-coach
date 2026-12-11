import { describe, expect, it } from "vitest";
import type { PortfolioValueSeries } from "@/lib/investments/value-series-data";
import { homePortfolio } from "./portfolio";

const series = (days: string[]): PortfolioValueSeries =>
  ({
    homeCurrency: "EUR",
    status: "partial",
    valueCents: 5_000,
    ranges: [{ range: "ALL", points: days.map((day) => ({ day, valueCents: 4_000 })) }],
  }) as unknown as PortfolioValueSeries;

describe("homePortfolio", () => {
  it("ends what is known at a gap just before tomorrow's exchange day", () => {
    // Dec 9–10 have no price; Dec 11 is already tomorrow somewhere in Asia.
    const out = homePortfolio(
      series(["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-11"]),
      new Date("2026-12-10T12:00:00Z"),
    );
    expect(out.history.map((p) => p.date)).toEqual(["2026-12-06", "2026-12-07", "2026-12-08"]);
    expect(out.historyFrom).toBe("2026-12-11");
  });

  it("knows the run of days that ends today", () => {
    const out = homePortfolio(
      series(["2026-12-06", "2026-12-08", "2026-12-09", "2026-12-10"]),
      new Date("2026-12-10T12:00:00Z"),
    );
    expect(out.historyFrom).toBe("2026-12-08");
  });
});
