import { describe, expect, it } from "vitest";
import type { TravelTransaction } from "./detect";
import { spendByPlace, spendUnknown, timelineRange, tripStats, tripTotals } from "./trip-stats";

const pay = (day: string, amountCents: number, currency = "EUR"): TravelTransaction => ({
  id: 1,
  bookingDate: new Date(`${day}T12:00:00Z`),
  amountCents,
  currency,
  merchantName: "Shop",
  rawDescription: "Shop",
  city: null,
});

const trip = (txs: TravelTransaction[]) => ({
  startDate: txs[0]?.bookingDate as Date,
  endDate: txs[txs.length - 1]?.bookingDate as Date,
  transactions: txs,
});

const toHome = (cents: number, ccy: string) =>
  ccy === "EUR" ? cents : ccy === "GBP" ? cents * 2 : null;

describe("tripStats", () => {
  it("converts each payment, so currencies are never added together", () => {
    const s = tripStats(
      trip([
        pay("2026-03-01", -1000),
        pay("2026-03-03", -500, "gbp"),
        pay("2026-03-03", -700, "XXX"),
      ]),
      toHome,
    );
    expect(s.spentCents).toBe(2000);
    expect(s.unconverted).toEqual(["XXX"]);
    expect(s.spentByCurrency).toEqual({ EUR: 1000, GBP: 500, XXX: 700 });
  });

  it("gives every day a bar, also those with nothing spent, and ignores refunds", () => {
    const s = tripStats(
      trip([pay("2026-02-27", -100), pay("2026-02-28", 900), pay("2026-03-01", -300)]),
      toHome,
    );
    expect(s.days).toBe(3);
    expect(s.daily).toEqual([
      { day: "2026-02-27", cents: 100 },
      { day: "2026-02-28", cents: 0 },
      { day: "2026-03-01", cents: 300 },
    ]);
    expect(s.spentCents).toBe(400);
    expect(s.perDayCents).toBe(133);
  });

  it("sums by week when the trip is longer than a month", () => {
    const s = tripStats(
      trip([pay("2026-01-01", -100), pay("2026-01-09", -200), pay("2026-02-10", -400)]),
      toHome,
    );
    expect(s.days).toBe(41);
    expect(s.daily).toHaveLength(6);
    expect(s.daily.map((d) => d.cents)).toEqual([100, 200, 0, 0, 0, 400]);
    expect(s.daily[1]?.day).toBe("2026-01-08");
  });
});

describe("spendByPlace", () => {
  it("keeps regions at home apart and puts the dearest first", () => {
    const stats = (spentCents: number) => ({
      ...tripStats(trip([pay("2026-03-01", -1)]), toHome),
      spentCents,
    });
    const out = spendByPlace([
      { trip: { countryCode: "ES", region: "Galicia" }, stats: stats(300) },
      { trip: { countryCode: "PT", region: null }, stats: stats(200) },
      { trip: { countryCode: "ES", region: "Asturias" }, stats: stats(900) },
      { trip: { countryCode: "PT", region: null }, stats: stats(500) },
    ]);
    expect(out.map((p) => [p.key, p.trips, p.spentCents])).toEqual([
      ["ES:Asturias", 1, 900],
      ["PT", 2, 700],
      ["ES:Galicia", 1, 300],
    ]);
  });
});

describe("timelineRange", () => {
  const at = (day: string) => trip([pay(day, -1)]);
  const now = new Date("2026-12-11T10:00:00Z");

  it("is the twelve months up to now when there is a trip in them", () => {
    expect(timelineRange([at("2024-01-05"), at("2026-01-02")], now)).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
      current: true,
    });
  });

  it("ends at the last trip when that was longer ago", () => {
    expect(timelineRange([at("2023-01-05"), at("2025-02-10")], now)).toEqual({
      from: "2024-03-01",
      to: "2025-02-28",
      current: false,
    });
  });
});

describe("tripTotals", () => {
  const span = (from: string, to: string, spentCents: number, unconverted: string[] = []) => ({
    trip: { startDate: new Date(`${from}T09:00:00Z`), endDate: new Date(`${to}T20:00:00Z`) },
    stats: { spentCents, unconverted },
  });

  it("counts a day on two trips once", () => {
    const out = tripTotals([
      span("2026-03-01", "2026-03-04", 4000, ["XXX"]),
      span("2026-03-04", "2026-03-05", 2000, ["AAA", "XXX"]),
      span("2026-05-10", "2026-05-10", 1000),
    ]);
    expect(out).toEqual({
      spentCents: 7000,
      daysAway: 6,
      perDayCents: 1167,
      unconverted: ["AAA", "XXX"],
    });
  });

  it("is zero with no trips", () => {
    expect(tripTotals([])).toEqual({ spentCents: 0, daysAway: 0, perDayCents: 0, unconverted: [] });
  });
});

describe("spendUnknown", () => {
  it("is unknown only when every payment lacked a rate", () => {
    expect(spendUnknown({ spentCents: 0, unconverted: ["GBP"] })).toBe(true);
    expect(spendUnknown({ spentCents: 1_200, unconverted: ["GBP"] })).toBe(false);
    expect(spendUnknown({ spentCents: 0, unconverted: [] })).toBe(false);
  });
});
