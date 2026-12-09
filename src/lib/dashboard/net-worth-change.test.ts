import { describe, expect, it } from "vitest";
import { netWorthChangeVsLastMonth } from "./net-worth-change";

const now = new Date(Date.UTC(2026, 11, 9));

describe("netWorthChangeVsLastMonth", () => {
  it("compares with the last snapshot before this month", () => {
    const pct = netWorthChangeVsLastMonth({
      points: [
        { date: "2026-11-15", netCents: 900_000 },
        { date: "2026-11-30", netCents: 1_000_000 },
        { date: "2026-12-05", netCents: 1_020_000 },
      ],
      totalCents: 1_050_000,
      thisMonthNetCents: 999_999,
      now,
    });
    expect(pct).toBeCloseTo(5);
  });

  it("estimates last month's end from this month's cash flow without snapshots", () => {
    const pct = netWorthChangeVsLastMonth({
      points: [{ date: "2026-12-02", netCents: 1 }],
      totalCents: 1_100_000,
      thisMonthNetCents: 100_000,
      now,
    });
    expect(pct).toBeCloseTo(10);
  });

  it("measures a fall from a negative baseline as a fall", () => {
    const pct = netWorthChangeVsLastMonth({
      points: [],
      totalCents: -120_000,
      thisMonthNetCents: -20_000,
      now,
    });
    expect(pct).toBeCloseTo(-20);
  });

  it("returns null when the baseline is zero", () => {
    expect(
      netWorthChangeVsLastMonth({ points: [], totalCents: 50_000, thisMonthNetCents: 50_000, now }),
    ).toBeNull();
  });
  it("returns null without a snapshot when the cash flow could not be converted", () => {
    expect(
      netWorthChangeVsLastMonth({ points: [], totalCents: 110_000, thisMonthNetCents: null, now }),
    ).toBeNull();
  });

  it("still uses a snapshot when the cash flow could not be converted", () => {
    const pct = netWorthChangeVsLastMonth({
      points: [{ date: "2026-11-30", netCents: 100_000 }],
      totalCents: 110_000,
      thisMonthNetCents: null,
      now,
    });
    expect(pct).toBeCloseTo(10);
  });
});
