import { describe, expect, it } from "vitest";
import type { AccountSeries } from "@/lib/accounts/account-series";
import { daysBetween } from "@/lib/accounts/series";
import type { InstitutionGroup } from "@/lib/dashboard/summary";
import type { PortfolioValueSeries } from "@/lib/investments/value-series-data";
import { accountGroups } from "./account-groups";
import { flowAverages } from "./flow";
import { budgetPace, monthSteps, paceAgainst } from "./month";
import { netWorthRanges } from "./net-worth-ranges";
import { homePortfolio } from "./portfolio";

const TODAY = "2026-12-11";
const days = (from: string) =>
  daysBetween(from, TODAY).map((date, i) => ({ date, netCents: 1_000 + i, complete: true }));

describe("netWorthRanges", () => {
  it("ends every range at the hero figure and starts it on the range's first day", () => {
    const r = netWorthRanges({
      points: days("2025-10-01"),
      totalCents: 99_999,
      knownFrom: "2025-10-01",
      maxPoints: 1_000,
    });
    expect(Object.keys(r)).toEqual(["1W", "1M", "3M", "YTD", "1Y", "ALL"]);
    expect(r["1W"]?.points[0]?.date).toBe("2026-12-04");
    expect(r["1M"]?.points[0]?.date).toBe("2026-11-11");
    expect(r.YTD?.points[0]?.date).toBe("2025-12-31");
    expect(r.ALL?.points[0]?.date).toBe("2025-10-01");
    for (const s of Object.values(r))
      expect(s.points.at(-1)).toEqual({ date: TODAY, value: 99_999 });
  });

  it("offers only ranges the data reaches back to", () => {
    const r = netWorthRanges({
      points: days("2025-01-01"),
      totalCents: 1,
      knownFrom: "2026-11-20",
    });
    expect(Object.keys(r)).toEqual(["1W", "ALL"]);
    expect(r.ALL?.points[0]?.date).toBe("2026-11-20");
  });

  it("starts after the last day with a balance left out, and draws nothing when that is today", () => {
    const points = days("2026-11-01");
    const gap = points.map((p) => ({ ...p, complete: p.date !== "2026-12-01" }));
    expect(
      netWorthRanges({ points: gap, totalCents: 1, knownFrom: "2026-11-01" }).ALL?.points[0]?.date,
    ).toBe("2026-12-02");
    const today = points.map((p) => ({ ...p, complete: p.date !== TODAY }));
    expect(netWorthRanges({ points: today, totalCents: 1, knownFrom: "2026-11-01" })).toEqual({});
    expect(netWorthRanges({ points, totalCents: 1, knownFrom: TODAY })).toEqual({});
    expect(netWorthRanges({ points: [], totalCents: 1, knownFrom: null })).toEqual({});
  });

  it("keeps long histories light", () => {
    const r = netWorthRanges({
      points: days("2024-12-12"),
      totalCents: 1,
      knownFrom: "2024-12-12",
    });
    expect(r.ALL?.points.length).toBe(120);
  });
});

describe("homePortfolio", () => {
  const series = (over: Partial<PortfolioValueSeries>): PortfolioValueSeries => ({
    homeCurrency: "EUR",
    status: "ok",
    valueCents: 300,
    ranges: [
      {
        range: "1M",
        points: [{ day: "2026-12-11", valueCents: 300, costCents: 250 }],
        change: { gainCents: 5, pct: 0.02 },
      },
      {
        range: "ALL",
        points: [
          { day: "2026-12-10", valueCents: 200, costCents: 200 },
          { day: "2026-12-11", valueCents: 300, costCents: 250 },
        ],
        change: null,
      },
    ],
    ...over,
  });

  it("counts the value and its history", () => {
    const p = homePortfolio(series({}));
    expect(p.valueCents).toBe(300);
    expect(p.history).toEqual([
      { date: "2026-12-10", cents: 200 },
      { date: "2026-12-11", cents: 300 },
    ]);
    expect(p.historyKnown).toBe(true);
    expect(p.month).toEqual({ values: [300], returnPct: 0.02 });
  });

  it("says when it can't be counted, or its past can't be drawn", () => {
    expect(homePortfolio(series({ status: "empty", valueCents: 0, ranges: [] })).valueCents).toBe(
      null,
    );
    const unpriced = homePortfolio(series({ status: "partial", valueCents: null }));
    expect([unpriced.valueCents, unpriced.unpriced]).toEqual([null, true]);
    expect(homePortfolio(series({ status: "missing_fx", ranges: [] })).historyKnown).toBe(false);
    expect(homePortfolio(series({ status: "partial" })).historyFrom).toBe("2026-12-10");
  });

  it("leaves out an exchange's day that hasn't started in UTC", () => {
    const eve = new Date("2026-12-10T16:00:00Z");
    expect(homePortfolio(series({}), eve).history).toEqual([{ date: "2026-12-10", cents: 200 }]);
  });

  it("starts after a gap in the middle of the history", () => {
    const day = (d: string) => ({ day: d, valueCents: 100, costCents: 100 });
    const p = homePortfolio(
      series({
        status: "partial",
        ranges: [
          {
            range: "ALL",
            // A holding without a price was held on the 3rd and the 4th.
            points: ["2026-12-01", "2026-12-02", "2026-12-05", "2026-12-06"].map(day),
            change: null,
          },
        ],
      }),
    );
    expect(p.historyFrom).toBe("2026-12-05");
  });
});

describe("accountGroups", () => {
  const acc = (id: number, over: Partial<InstitutionGroup["accounts"][number]>) => ({
    id,
    name: `A${id}`,
    ibanLast4: null,
    balanceCents: 100,
    currency: "EUR",
    kind: "bank" as const,
    isManual: false,
    purpose: null,
    debtRateBps: null,
    debtMinPaymentCents: null,
    interestRateBps: null,
    interestCatalogKey: null,
    hasInterestHistory: false,
    ...over,
  });
  const institution = (accounts: InstitutionGroup["accounts"]) =>
    ({ institutionName: "Bank", institutionLogoUrl: null, accounts }) as InstitutionGroup;
  const series = (id: number, knownFrom: string): [number, AccountSeries] => [
    id,
    {
      accountId: id,
      currency: "EUR",
      approximate: false,
      mixedCurrency: false,
      knownFrom,
      reliableFrom: knownFrom,
      sameCurrencyFrom: knownFrom,
      points: daysBetween("2026-10-01", TODAY).map((date, i) => ({
        date,
        balanceCents: i,
        approximate: false,
      })),
    },
  ];

  it("groups by what the money is for, with totals from the breakdown", () => {
    const groups = accountGroups({
      institutions: [
        institution([
          acc(1, {}),
          acc(2, { purpose: "emergency" }),
          acc(3, { kind: "vehicle" }),
          acc(4, { kind: "property" }),
          acc(5, { kind: "loan", currency: "USD" }),
        ]),
      ],
      lines: [
        { key: "spending", cents: 100, heldCents: 100, count: 1 },
        { key: "emergency", cents: 100, heldCents: 100, count: 1 },
        { key: "portfolio", cents: 900, heldCents: 900, count: 1 },
        { key: "property", cents: 5, heldCents: 5, count: 1 },
        { key: "vehicle", cents: 6, heldCents: 6, count: 1 },
      ],
      series: new Map(),
      homeCents: new Map([1, 2, 3, 4].map((id) => [id, 100])),
    });
    expect(groups.map((g) => g.unconverted)).toEqual([0, 0, 0, 0, 1]);
    expect(groups.map((g) => [g.key, g.totalCents, g.rows.length, g.hasPortfolio])).toEqual([
      ["spending", 100, 1, false],
      ["emergency", 100, 1, false],
      ["investments", 900, 0, true],
      ["property", 11, 2, false],
      ["debts", null, 1, false], // no rate for the dollar loan
    ]);
  });

  it("counts the accounts a group's total leaves out", () => {
    const [g] = accountGroups({
      institutions: [institution([acc(1, {}), acc(2, { currency: "GBP" })])],
      lines: [{ key: "spending", cents: 100, heldCents: 100, count: 1 }],
      series: new Map(),
      homeCents: new Map([
        [1, 100],
        [2, null],
      ]),
    });
    expect([g?.totalCents, g?.unconverted]).toEqual([100, 1]);
  });

  it("shows a 30-day trend only for accounts with records that far back", () => {
    const [g] = accountGroups({
      institutions: [institution([acc(1, {}), acc(2, {}), acc(3, {}), acc(4, {})])],
      lines: [],
      series: new Map([series(1, "2026-10-01"), series(2, TODAY), series(4, "2026-12-10")]),
      homeCents: new Map(),
    });
    const trend = g?.rows[0]?.trend;
    expect(trend?.values.length).toBe(31);
    expect(trend?.changePct).toBeCloseTo(30 / 41);
    // Today only, nothing at all, and only since yesterday.
    expect(g?.rows.slice(1).map((r) => r.trend)).toEqual([null, null, null]);
  });

  it("says what a foreign account adds, so the rows add up to the total", () => {
    const [g] = accountGroups({
      institutions: [institution([acc(1, {}), acc(2, { currency: "USD", balanceCents: 200 })])],
      lines: [{ key: "spending", cents: 280, heldCents: 280, count: 2 }],
      series: new Map(),
      homeCents: new Map([
        [1, 100],
        [2, 180],
      ]),
    });
    expect(g?.rows.map((r) => [r.balanceCents, r.currency, r.homeCents])).toEqual([
      [100, "EUR", 100],
      [200, "USD", 180],
    ]);
    expect(g?.rows.reduce((s, r) => s + (r.homeCents ?? 0), 0)).toBe(g?.totalCents);
  });
});

describe("monthSteps", () => {
  const labels = { income: "In", rest: "Rest", saved: "Left" };
  const sum = (steps: { value: number }[]) => steps.reduce((s, x) => s + x.value, 0);

  it("adds up to income minus spending, uncategorised included", () => {
    const steps = monthSteps({
      incomeCents: 1_000,
      spentCents: 700,
      categories: [
        { key: "a", label: "A", spentCents: 100 },
        { key: "b", label: "B", spentCents: 300 },
        // A category's own key can be one the other steps use.
        { key: "income", label: "C", spentCents: 200 },
      ],
      labels,
    });
    expect(steps.map((s) => [s.key, s.value])).toEqual([
      ["income", 1_000],
      ["category:b", -300],
      ["category:income", -200],
      ["rest", -200],
      ["saved", 0],
    ]);
    expect(sum(steps)).toBe(300);
  });

  it("still adds up when the categories round to more than the month", () => {
    const steps = monthSteps({
      incomeCents: 10,
      spentCents: 1,
      categories: [
        { key: "a", label: "A", spentCents: 1 },
        { key: "b", label: "B", spentCents: 1 },
      ],
      labels,
    });
    expect(sum(steps)).toBe(9);
    expect(steps.map((s) => s.key)).not.toContain("rest");
  });

  it("leaves out the rest when the categories explain everything", () => {
    const steps = monthSteps({ incomeCents: 0, spentCents: 0, categories: [], labels });
    expect(steps.map((s) => s.key)).toEqual(["income", "saved"]);
  });
});

describe("paceAgainst", () => {
  const month = (cumulative: number[], unconverted: string[] = [], currency = "EUR") => ({
    cumulative,
    unconverted,
    currency,
  });

  it("compares the same day, or the last one of a shorter month", () => {
    expect(paceAgainst(month([10, 30]), month([20, 50, 90]))).toEqual({
      day: 2,
      spentCents: 30,
      previousCents: 50,
      diffCents: -20,
    });
    expect(paceAgainst(month([1, 2, 3]), month([5, 9]))?.previousCents).toBe(9);
  });

  it("compares the final totals of months that are over", () => {
    expect(paceAgainst(month([10, 100]), month([20, 100, 1_000]), { wholeMonths: true })).toEqual({
      day: 2,
      spentCents: 100,
      previousCents: 1_000,
      diffCents: -900,
    });
  });

  it("has nothing to say without a comparable month", () => {
    expect(paceAgainst(month([10]), month([0, 0]))).toBe(null);
    expect(paceAgainst(month([10], ["JPY"]), month([5]))).toBe(null);
    expect(paceAgainst(month([]), month([5]))).toBe(null);
    // Read either side of a change of home currency.
    expect(paceAgainst(month([10]), month([5], [], "GBP"))).toBe(null);
  });
});

describe("flowAverages", () => {
  const month = (incomeCents: number, expenseCents: number) => ({ incomeCents, expenseCents });

  it("averages only the months with money moving", () => {
    expect(flowAverages([month(0, 0), month(100, 0), month(101, 50)])).toEqual({
      incomeCents: 101, // 100.5
      expenseCents: 25,
    });
  });

  it("has no average without any", () => {
    expect(flowAverages([])).toBeNull();
    expect(flowAverages([month(0, 0)])).toBeNull();
  });
});

it("budgetPace spreads a budget evenly over the month", () => {
  expect(budgetPace(30_000, 10, 30)).toBe(10_000);
  expect(budgetPace(30_000, 31, 30)).toBe(30_000);
});
