import { describe, expect, it } from "vitest";
import { type BalancePoint, daysBetween } from "@/lib/accounts/series";
import {
  buildInterestView,
  dailyRate,
  earnedByDay,
  monthlyEstimate,
  projectedByDay,
  rateOn,
} from "./accrual";

const flat = (from: string, to: string, balanceCents: number): BalancePoint[] =>
  daysBetween(from, to).map((date) => ({ date, balanceCents, approximate: false }));
const sum = (m: ReadonlyMap<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

describe("dailyRate", () => {
  it("compounds back to the yearly AER over 365 days", () => {
    expect((1 + dailyRate(366)) ** 365 - 1).toBeCloseTo(0.0366, 10);
    expect(dailyRate(0)).toBe(0);
  });
});

describe("monthlyEstimate", () => {
  it("is about a twelfth of a year's interest, and nothing on a debt or no rate", () => {
    // 26,000.00 at 3.66%: about 78 a month.
    expect(monthlyEstimate(2_600_000, 366)).toBe(7_800);
    expect(monthlyEstimate(-50_000, 366)).toBe(0);
    expect(monthlyEstimate(100_000, 0)).toBe(0);
  });
});

describe("rateOn", () => {
  const periods = [
    { from: "2026-01-10", rateBps: 200 },
    { from: "2026-03-01", rateBps: null },
    { from: "2026-05-01", rateBps: 300 },
  ];
  it("takes the last period started on or before the day", () => {
    expect(rateOn(periods, "2026-01-09")).toBeNull();
    expect(rateOn(periods, "2026-01-10")).toBe(200);
    expect(rateOn(periods, "2026-04-30")).toBeNull();
    expect(rateOn(periods, "2026-12-31")).toBe(300);
  });
});

describe("earnedByDay", () => {
  it("earns on positive balances only, at the rate of each day", () => {
    const points: BalancePoint[] = [
      { date: "2026-03-01", balanceCents: 100_000, approximate: false },
      { date: "2026-03-02", balanceCents: -5_000, approximate: false },
      { date: "2026-03-03", balanceCents: 100_000, approximate: false },
      { date: "2026-03-04", balanceCents: 100_000, approximate: false },
    ];
    const earned = earnedByDay(points, [
      { from: "2026-03-01", rateBps: 365 },
      { from: "2026-03-04", rateBps: null },
    ]);
    expect([...earned.keys()]).toEqual(["2026-03-01", "2026-03-03"]);
    expect(earned.get("2026-03-01")).toBeCloseTo(100_000 * dailyRate(365), 8);
  });
});

describe("projectedByDay", () => {
  it("starts the day after today and compounds to the AER over a year", () => {
    const days = projectedByDay(1_000_000, 300, "2026-12-31", "2027-12-31");
    expect(days.has("2026-12-31")).toBe(false);
    expect(days.size).toBe(365);
    expect(sum(days)).toBeCloseTo(30_000, 0);
  });
  it("is empty with no rate or no money", () => {
    expect(projectedByDay(1_000_000, null, "2026-01-01", "2026-12-31").size).toBe(0);
    expect(projectedByDay(0, 300, "2026-01-01", "2026-12-31").size).toBe(0);
  });
});

describe("buildInterestView", () => {
  it("is null for an account that never had a rate", () => {
    expect(
      buildInterestView({
        currency: "EUR",
        points: flat("2026-12-01", "2026-12-12", 100_000),
        periods: [{ from: "2026-12-01", rateBps: null }],
        balanceCents: 100_000,
        knownFrom: "2025-01-01",
        today: "2026-12-12",
      }),
    ).toBeNull();
  });

  it("splits this month into earned and expected, and months into past and ahead", () => {
    const view = buildInterestView({
      currency: "usd",
      points: flat("2026-10-15", "2026-12-12", 2_600_000),
      periods: [{ from: "2026-10-15", rateBps: 366 }],
      balanceCents: 2_600_000,
      knownFrom: "2025-01-01",
      today: "2026-12-12",
    })!;
    expect(view.currency).toBe("USD");
    expect(view.since).toBe("2026-10-15");
    expect(view.rateBps).toBe(366);
    // From the rate's month (not five months back) to six months ahead.
    expect(view.months.map((m) => m.key)).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
      "2027-03",
      "2027-04",
      "2027-05",
      "2027-06",
    ]);
    const [oct, nov, dec, jan] = view.months;
    expect(oct!.projectedCents).toBe(0);
    expect(nov!.projectedCents).toBe(0);
    // 30 days of November at 3.66%.
    expect(nov!.earnedCents).toBe(Math.round(30 * 2_600_000 * dailyRate(366)));
    expect(dec!.earnedCents).toBe(Math.round(12 * 2_600_000 * dailyRate(366)));
    expect(dec!.projectedCents).toBeGreaterThan(0);
    expect(jan!.earnedCents).toBe(0);
    expect(view.thisMonth).toEqual(dec);
    expect(view.totalEarnedCents).toBe(Math.round((17 + 30 + 12) * 2_600_000 * dailyRate(366)));
    // A year ahead at 3.66% is about 3.66% of the balance.
    expect(view.next[12] / 2_600_000).toBeCloseTo(0.0366, 3);
    expect(view.next[3]).toBeLessThan(view.next[6]);
  });

  it("rolls years up across the year's end and projects next year in full", () => {
    const view = buildInterestView({
      currency: "EUR",
      points: flat("2025-11-01", "2026-12-12", 1_000_000),
      periods: [{ from: "2025-11-01", rateBps: 250 }],
      balanceCents: 1_000_000,
      knownFrom: "2025-01-01",
      today: "2026-12-12",
    })!;
    expect(view.years.map((y) => y.key)).toEqual(["2025", "2026", "2027"]);
    expect(view.years[0]!.projectedCents).toBe(0);
    expect(view.years[0]!.earnedCents).toBe(Math.round(61 * 1_000_000 * dailyRate(250)));
    expect(view.years[1]!.projectedCents).toBeGreaterThan(0);
    expect(view.years[2]!.earnedCents).toBe(0);
    expect(view.years[2]!.projectedCents / 1_000_000).toBeCloseTo(0.025, 3);
    // Five months back at most.
    expect(view.months[0]!.key).toBe("2026-07");
  });

  it("keeps the history of a cleared rate and expects nothing more", () => {
    const view = buildInterestView({
      currency: "EUR",
      points: flat("2026-11-01", "2026-12-12", 1_000_000),
      periods: [
        { from: "2026-11-01", rateBps: 200 },
        { from: "2026-12-01", rateBps: null },
      ],
      balanceCents: 1_000_000,
      knownFrom: "2025-01-01",
      today: "2026-12-12",
    })!;
    expect(view.rateBps).toBeNull();
    expect(view.totalEarnedCents).toBe(Math.round(30 * 1_000_000 * dailyRate(200)));
    expect(view.thisMonth).toMatchObject({ earnedCents: 0, projectedCents: 0 });
    expect(view.next[12]).toBe(0);
  });

  it("uses the recorded balance of each day, and says when some were worked back", () => {
    const points: BalancePoint[] = [
      { date: "2026-12-10", balanceCents: 500_000, approximate: true },
      { date: "2026-12-11", balanceCents: 1_000_000, approximate: false },
      { date: "2026-12-12", balanceCents: 1_000_000, approximate: false },
    ];
    const view = buildInterestView({
      currency: "EUR",
      points,
      periods: [{ from: "2026-12-10", rateBps: 300 }],
      balanceCents: 1_000_000,
      knownFrom: "2025-01-01",
      today: "2026-12-12",
    })!;
    expect(view.thisMonth.earnedCents).toBe(Math.round(2_500_000 * dailyRate(300)));
    expect(view.approximate).toBe(true);
  });

  it("counts from the first known balance when the rate is older, and says so", () => {
    const input = {
      currency: "USD",
      points: flat("2026-11-01", "2026-12-12", 1_000_000),
      periods: [{ from: "2026-11-01", rateBps: 200 }],
      balanceCents: 1_000_000,
      today: "2026-12-12",
    };
    const view = buildInterestView({ ...input, knownFrom: "2026-12-10" })!;
    expect(view).toMatchObject({ since: "2026-12-10", partial: true });
    expect(view.totalEarnedCents).toBe(Math.round(3 * 1_000_000 * dailyRate(200)));
    // What is expected only depends on today's balance.
    const whole = buildInterestView({ ...input, knownFrom: "2026-11-01" })!;
    expect(whole).toMatchObject({ since: "2026-11-01", partial: false });
    expect(view.next).toEqual(whole.next);
  });
});
