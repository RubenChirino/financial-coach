import { describe, expect, it } from "vitest";
import {
  MAX_DATES,
  MAX_SEARCH,
  parseTransactionQuery,
  toggleDate,
  transactionsHref,
} from "./filters";

describe("parseTransactionQuery", () => {
  it("reads every filter", () => {
    expect(
      parseTransactionQuery({
        review: "1",
        q: "  cafe ",
        accountId: "7",
        dates: "2026-11-03,2026-11-01",
        heatmapYear: "2025",
      }),
    ).toEqual({
      review: true,
      q: "cafe",
      accountId: 7,
      dates: ["2026-11-01", "2026-11-03"],
      heatmapYear: 2025,
    });
  });

  it("ignores what isn't valid", () => {
    expect(
      parseTransactionQuery({
        review: "yes",
        accountId: "-3",
        dates: "2026-11-01,nope,2026-02-30,2026-13-01,2026-11-01,' OR 1=1",
        heatmapYear: "99999",
      }),
    ).toEqual({
      review: false,
      q: "",
      accountId: undefined,
      dates: ["2026-11-01"],
      heatmapYear: undefined,
    });
  });

  it("takes the first of a repeated parameter and caps the days", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
    );
    const read = parseTransactionQuery({ q: ["a", "b"], dates: many.join(",") });
    expect(read.q).toBe("a");
    expect(read.dates).toEqual(many.slice(0, MAX_DATES));
    expect(parseTransactionQuery({ q: "x".repeat(MAX_SEARCH + 1) }).q).toHaveLength(MAX_SEARCH);
  });
});

describe("transactionsHref", () => {
  it("is the plain page without filters", () => {
    expect(transactionsHref({})).toBe("/transactions");
    expect(transactionsHref({ q: "", dates: [], review: false })).toBe("/transactions");
  });

  it("round-trips through the parser", () => {
    const query = {
      review: true,
      q: "café & co",
      accountId: 4,
      dates: ["2025-02-01", "2025-02-03"],
      heatmapYear: 2025,
    };
    const params = new URL(transactionsHref(query), "http://x").searchParams;
    expect(parseTransactionQuery(Object.fromEntries(params))).toEqual(query);
  });
});

describe("toggleDate", () => {
  it("adds in order and takes off", () => {
    const two = toggleDate(["2026-11-03"], "2026-11-01");
    expect(two).toEqual(["2026-11-01", "2026-11-03"]);
    expect(toggleDate(two, "2026-11-03")).toEqual(["2026-11-01"]);
  });

  it("stops at the most the listing takes", () => {
    const full = Array.from({ length: MAX_DATES }, (_, i) => {
      const day = new Date(Date.UTC(2026, 0, 1 + i));
      return day.toISOString().slice(0, 10);
    });
    // Neither added nor swapped for one already picked.
    expect(toggleDate(full, "2026-03-01")).toEqual(full);
  });
});
