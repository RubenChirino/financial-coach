import { describe, expect, it } from "vitest";
import { parseConcept, parseTickers } from "./edgar";
import {
  deriveFundamentals,
  durations,
  instantAt,
  latestTtmEnd,
  ttmEnding,
  type XbrlFact,
} from "./edgar-math";
import { earningsYield } from "./types";

// Synthetic filings for a company whose fiscal year ends on 30 September.
const d = (start: string, end: string, val: number, form = "10-Q", filed = end): XbrlFact => ({
  start,
  end,
  val,
  form,
  filed,
});
const i = (end: string, val: number, form = "10-Q"): XbrlFact => ({ end, val, form, filed: end });

const revenue: XbrlFact[] = [
  d("2023-10-01", "2024-09-30", 400, "10-K"),
  d("2024-10-01", "2025-09-30", 440, "10-K"),
  // Year to date and the discrete second quarter, both a year apart.
  d("2024-10-01", "2025-03-31", 210),
  d("2025-01-01", "2025-03-31", 100),
  d("2025-10-01", "2026-03-31", 250),
  d("2026-01-01", "2026-03-31", 120),
  // A restatement filed later wins over the original.
  d("2024-10-01", "2025-03-31", 200, "10-Q", "2026-05-01"),
  // An 8-K isn't a periodic report.
  d("2025-10-01", "2026-06-30", 999, "8-K"),
];

describe("ttmEnding", () => {
  const spans = durations(revenue);

  it("adds this year's year-to-date to the last annual figure, minus the same span a year earlier", () => {
    // 440 + 250 − 200 (the restated prior half-year).
    expect(ttmEnding(spans, "2026-03-31")).toBe(490);
  });

  it("uses an annual figure that ends on the day directly", () => {
    expect(ttmEnding(spans, "2025-09-30")).toBe(440);
  });

  it("is null when the filings can't build the period", () => {
    expect(ttmEnding(spans, "2023-06-30")).toBeNull();
  });

  it("finds the latest end it can build", () => {
    expect(latestTtmEnd(spans)).toBe("2026-03-31");
  });
});

describe("instantAt", () => {
  it("takes the balance on the day or the latest before it, not a stale one", () => {
    const equity = [i("2025-09-30", 900, "10-K"), i("2026-03-31", 1000)];
    expect(instantAt(equity, "2026-03-31")).toBe(1000);
    expect(instantAt(equity, "2026-02-01")).toBe(900);
    expect(instantAt(equity, "2027-03-31")).toBeNull();
  });
});

describe("deriveFundamentals", () => {
  it("builds trailing growth, margin, ROE and leverage", () => {
    const f = deriveFundamentals({
      revenue,
      netIncome: [
        d("2024-10-01", "2025-09-30", 88, "10-K"),
        d("2024-10-01", "2025-03-31", 40),
        d("2025-10-01", "2026-03-31", 50),
      ],
      eps: [
        d("2024-10-01", "2025-09-30", 4.4, "10-K"),
        d("2024-10-01", "2025-03-31", 2),
        d("2025-10-01", "2026-03-31", 2.5),
      ],
      equity: [i("2026-03-31", 490)],
      debt: [i("2026-03-31", 245)],
    });
    expect(f?.asOf).toBe("2026-03-31");
    expect(f?.revenueTtm).toBe(490);
    expect(f?.netIncomeTtm).toBe(98);
    expect(f?.epsTtm).toBeCloseTo(4.9);
    // The twelve months to March 2025 need the half-year to March 2024, which isn't filed.
    expect(f?.revenueGrowth).toBeNull();
    expect(f?.netMargin).toBeCloseTo(0.2);
    expect(f?.roe).toBeCloseTo(0.2);
    expect(f?.debtToEquity).toBeCloseTo(0.5);
  });

  it("computes growth against the twelve months a year earlier", () => {
    const f = deriveFundamentals({
      revenue: [
        d("2023-10-01", "2024-09-30", 400, "10-K"),
        d("2024-10-01", "2025-09-30", 440, "10-K"),
      ],
      netIncome: [d("2024-10-01", "2025-09-30", 44, "10-K")],
      eps: [],
      equity: [],
      debt: [],
    });
    expect(f?.revenueGrowth).toBeCloseTo(0.1);
    expect(f?.roe).toBeNull();
    expect(f?.epsTtm).toBeNull();
  });

  it("is null without any trailing period", () => {
    expect(
      deriveFundamentals({ revenue: [], netIncome: [], eps: [], equity: [], debt: [] }),
    ).toBeNull();
  });
});

describe("EDGAR parsing", () => {
  it("maps tickers to CIKs and skips malformed rows", () => {
    const map = parseTickers({
      "0": { cik_str: 1, ticker: "aaa", title: "A" },
      "1": { cik_str: "2", ticker: "BBB" },
      "2": null,
    });
    expect([...map]).toEqual([["AAA", 1]]);
  });

  it("reads one unit's rows from a companyconcept answer", () => {
    const rows = parseConcept(
      {
        units: {
          USD: [
            { start: "2025-01-01", end: "2025-12-31", val: 5, form: "10-K", filed: "2026-02-01" },
            { end: 3 },
          ],
        },
      },
      "USD",
    );
    expect(rows).toEqual([
      { start: "2025-01-01", end: "2025-12-31", val: 5, form: "10-K", filed: "2026-02-01" },
    ]);
    expect(parseConcept({ units: {} }, "USD")).toEqual([]);
  });
});

describe("earningsYield", () => {
  it("is EPS over price, only in the filing's currency", () => {
    expect(earningsYield({ epsTtm: 5, currency: "USD" }, 100, "USD")).toBeCloseTo(0.05);
    expect(earningsYield({ epsTtm: 5, currency: "USD" }, 100, "EUR")).toBeNull();
    expect(earningsYield({ epsTtm: null, currency: "USD" }, 100, "USD")).toBeNull();
  });
});
