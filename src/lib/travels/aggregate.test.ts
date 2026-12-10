import { describe, expect, it } from "vitest";
import { aggregateTravelsByCountry } from "./aggregate";

const trip = (
  countryCode: string,
  start: string,
  end: string,
  totalSpentCents: number,
  opts: { region?: string | null; currency?: string } = {},
) => ({
  countryCode,
  region: opts.region ?? null,
  currency: opts.currency ?? "EUR",
  totalSpentCents,
  startDate: new Date(`${start}T10:00:00Z`),
  endDate: new Date(`${end}T18:00:00Z`),
});

describe("aggregateTravelsByCountry", () => {
  it("sums trips, spend and days per country, most visited first", () => {
    const out = aggregateTravelsByCountry([
      trip("pt", "2026-01-10", "2026-01-12", 30_000),
      trip("FR", "2026-02-01", "2026-02-01", 9_000),
      trip("PT", "2026-05-01", "2026-05-04", 50_000),
      trip("ES", "2026-06-01", "2026-06-02", 12_000, { region: "Galicia" }),
    ]);
    expect(out[0]).toEqual({
      countryCode: "PT",
      trips: 2,
      spentByCurrency: { EUR: 80_000 },
      days: 3 + 4,
      lastVisited: Date.parse("2026-05-04T18:00:00Z"),
      domestic: false,
    });
    expect(out.map((c) => c.countryCode)).toEqual(["PT", "ES", "FR"]);
    expect(out.find((c) => c.countryCode === "FR")?.days).toBe(1);
    expect(out.find((c) => c.countryCode === "ES")?.domestic).toBe(true);
  });

  it("keeps totals in different currencies apart", () => {
    const [gb] = aggregateTravelsByCountry([
      trip("GB", "2026-01-10", "2026-01-12", 10_000, { currency: "EUR" }),
      trip("GB", "2026-04-10", "2026-04-12", 10_000, { currency: "gbp" }),
    ]);
    expect(gb?.spentByCurrency).toEqual({ EUR: 10_000, GBP: 10_000 });
  });

  it("dates the last visit from the trips themselves, before 1970 too", () => {
    const [it1] = aggregateTravelsByCountry([trip("IT", "1965-07-01", "1965-07-05", 100)]);
    expect(it1?.lastVisited).toBe(Date.parse("1965-07-05T18:00:00Z"));
  });
});
