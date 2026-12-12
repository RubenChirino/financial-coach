import { describe, expect, it } from "vitest";
import { buildNetWorthBreakdown, lineFor, mergeNetWorth } from "./breakdown";

describe("lineFor", () => {
  it("puts money accounts on their purpose (spending when unset) and the rest on their kind", () => {
    expect(lineFor({ kind: "bank", purpose: null })).toBe("spending");
    expect(lineFor({ kind: "cash", purpose: "emergency" })).toBe("emergency");
    expect(lineFor({ kind: "investment", purpose: null })).toBe("investmentAccounts");
    expect(lineFor({ kind: "loan", purpose: null })).toBe("debts");
    expect(lineFor({ kind: "vehicle", purpose: "savings" })).toBe("vehicle");
  });
});

describe("buildNetWorthBreakdown", () => {
  it("sums lines in order, nets debts, and counts unconverted accounts", () => {
    const b = buildNetWorthBreakdown({
      currency: "EUR",
      accounts: [
        { kind: "loan", purpose: null, homeCents: -500_000 },
        { kind: "bank", purpose: null, homeCents: 200_000 },
        { kind: "bank", purpose: "emergency", homeCents: 600_000 },
        { kind: "bank", purpose: null, homeCents: 50_000 },
        { kind: "cash", purpose: null, homeCents: null },
      ],
      portfolioCents: 1_000_000,
    });
    expect(b.lines).toEqual([
      { key: "spending", cents: 250_000, heldCents: 250_000, count: 2 },
      { key: "emergency", cents: 600_000, heldCents: 600_000, count: 1 },
      { key: "portfolio", cents: 1_000_000, heldCents: 1_000_000, count: 1 },
      { key: "debts", cents: -500_000, heldCents: 0, count: 1 },
    ]);
    expect(b).toMatchObject({
      assetsCents: 1_850_000,
      debtsCents: -500_000,
      totalCents: 1_350_000,
      unconverted: 1,
      possibleDuplicate: false,
    });
  });

  it("counts an overdrawn account as owed, not as less of the others", () => {
    const b = buildNetWorthBreakdown({
      currency: "EUR",
      accounts: [20_000, -10_000].map((homeCents) => ({ kind: "bank", purpose: null, homeCents })),
      portfolioCents: null,
    });
    expect(b.lines).toEqual([{ key: "spending", cents: 10_000, heldCents: 20_000, count: 2 }]);
    expect(b).toMatchObject({ assetsCents: 20_000, debtsCents: -10_000, totalCents: 10_000 });
  });

  it("flags a manual investment account next to the Investments ledger", () => {
    const accounts = [{ kind: "investment" as const, purpose: null, homeCents: 300_000 }];
    expect(
      buildNetWorthBreakdown({ currency: "EUR", accounts, portfolioCents: 290_000 })
        .possibleDuplicate,
    ).toBe(true);
    expect(
      buildNetWorthBreakdown({ currency: "EUR", accounts, portfolioCents: null }).possibleDuplicate,
    ).toBe(false);
    expect(
      buildNetWorthBreakdown({ currency: "EUR", accounts, portfolioCents: 0 }).possibleDuplicate,
    ).toBe(false);
  });
});

describe("mergeNetWorth", () => {
  it("adds the portfolio day by day, carrying each side over its gaps", () => {
    const merged = mergeNetWorth(
      [
        { date: "2026-03-01", cents: 100, complete: true },
        { date: "2026-03-02", cents: 110, complete: false },
        { date: "2026-03-03", cents: 120, complete: true },
      ],
      // Priced on market days only, starting on the 2nd.
      [
        { date: "2026-03-02", cents: 1_000 },
        { date: "2026-03-04", cents: 1_100 },
      ],
    );
    expect(merged).toEqual([
      { date: "2026-03-01", netCents: 100, accountsCents: 100, portfolioCents: 0, complete: true },
      {
        date: "2026-03-02",
        netCents: 1_110,
        accountsCents: 110,
        portfolioCents: 1_000,
        complete: false,
      },
      {
        date: "2026-03-03",
        netCents: 1_120,
        accountsCents: 120,
        portfolioCents: 1_000,
        complete: true,
      },
      {
        date: "2026-03-04",
        netCents: 1_220,
        accountsCents: 120,
        portfolioCents: 1_100,
        complete: true,
      },
    ]);
  });
});
