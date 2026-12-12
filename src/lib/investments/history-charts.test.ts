import { describe, expect, it } from "vitest";
import { dividendsByMonth, realizedByMonth } from "./history-charts";

describe("realizedByMonth", () => {
  it("splits gains from losses and fills the months between", () => {
    expect(
      realizedByMonth([
        { key: "2026-03", label: "", realizedCents: -500, sells: 1 },
        { key: "2025-12", label: "", realizedCents: 1_200, sells: 2 },
      ]),
    ).toEqual([
      { key: "2025-12", values: [1_200, 0] },
      { key: "2026-01", values: [0, 0] },
      { key: "2026-02", values: [0, 0] },
      { key: "2026-03", values: [0, -500] },
    ]);
  });

  it("is empty without sells", () => {
    expect(realizedByMonth([])).toEqual([]);
  });
});

describe("dividendsByMonth", () => {
  it("adds up what arrived and what was withheld, a month at a time", () => {
    const paid = (day: string, netCents: number, withholdingCents: number) => ({
      txnId: 0,
      symbol: "X",
      name: "X",
      paidAt: Date.parse(`${day}T00:00:00Z`),
      grossCents: netCents + withholdingCents,
      withholdingCents,
      netCents,
    });
    expect(
      dividendsByMonth(
        [paid("2026-01-15", 300, 50), paid("2026-01-30", 100, 0), paid("2026-03-01", 80, 20)],
        "UTC",
      ),
    ).toEqual([
      { key: "2026-01", values: [400, 50] },
      { key: "2026-02", values: [0, 0] },
      { key: "2026-03", values: [80, 20] },
    ]);
  });

  it("puts a payment in the month the list shows it in", () => {
    // March 1 at noon in Kiritimati (UTC+14) is February 28 in UTC.
    const row = {
      txnId: 0,
      symbol: "X",
      name: "X",
      paidAt: Date.parse("2026-02-28T22:00:00Z"),
      grossCents: 100,
      withholdingCents: 0,
      netCents: 100,
    };
    expect(dividendsByMonth([row], "Pacific/Kiritimati").map((m) => m.key)).toEqual(["2026-03"]);
    expect(dividendsByMonth([row], "UTC").map((m) => m.key)).toEqual(["2026-02"]);
  });
});
