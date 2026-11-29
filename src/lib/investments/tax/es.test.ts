import { describe, expect, it } from "vitest";
import type { Realization } from "../lots";
import { type Acquisition, lossSales, savingsTax, scaleFor, taxYears, washSales } from "./es";

const U = 100_000_000;
const t = (day: string) => Date.parse(`${day}T12:00:00Z`);

const buy = (id: number, day: string, units: number): Acquisition => ({
  buyTxnId: id,
  securityId: 1,
  ownership: "sole",
  at: t(day),
  unitsE8: units * U,
});

const real = (
  sellTxnId: number,
  buyTxnId: number,
  day: string,
  units: number,
  realizedEuros: number,
): Realization => ({
  sellTxnId,
  buyTxnId,
  securityId: 1,
  ownership: "sole",
  unitsE8: units * U,
  openedAt: 0,
  closedAt: t(day),
  costCents: 0,
  proceedsCents: 0,
  realizedCents: realizedEuros * 100,
});

describe("Spanish savings scale", () => {
  it("taxes a base progressively with the 2026 bands", () => {
    const { brackets, assumed } = scaleFor(2026);
    expect(assumed).toBe(false);
    // 6,000 × 19% + 44,000 × 21% + 10,000 × 23%
    expect(savingsTax(6_000_000, brackets)).toBe(1_268_000);
    expect(savingsTax(0, brackets)).toBe(0);
    // Above 300,000 the 2026 rate is 30% (28% in 2024).
    expect(savingsTax(40_000_000, brackets) - savingsTax(30_000_000, brackets)).toBe(3_000_000);
    expect(
      savingsTax(40_000_000, scaleFor(2024).brackets) -
        savingsTax(30_000_000, scaleFor(2024).brackets),
    ).toBe(2_800_000);
  });

  it("uses the nearest stored year outside the table, marked as assumed", () => {
    expect(scaleFor(2031)).toMatchObject({ year: 2026, assumed: true });
    expect(scaleFor(2010)).toMatchObject({ year: 2023, assumed: true });
  });
});

describe("2-month rule", () => {
  const eu = () => false;

  it("defers a loss while units bought within two months are held, then releases it", () => {
    const realized = [
      real(10, 1, "2026-03-01", 10, -500),
      // The repurchase is sold in 2027: the deferred loss comes back then.
      real(11, 2, "2027-02-01", 10, 50),
    ];
    const buys = [buy(1, "2025-06-01", 10), buy(2, "2026-03-20", 10)];
    const [d] = washSales(lossSales(realized, eu), buys, realized, t("2027-06-01"));
    expect(d).toMatchObject({
      sellTxnId: 10,
      windowMonths: 2,
      deferredCents: -50_000,
      pendingCents: 0,
    });
    expect(d?.releases).toEqual([{ at: t("2027-02-01"), cents: -50_000 }]);
  });

  it("ignores a buy outside the window and one the sale itself consumed", () => {
    const realized = [real(10, 1, "2026-03-01", 10, -500)];
    // Bought a month before and sold in the same sale: not held after it.
    const buys = [buy(1, "2026-02-01", 10), buy(2, "2026-06-01", 10)];
    expect(washSales(lossSales(realized, eu), buys, realized, t("2026-12-31"))).toEqual([]);
  });

  it("defers in proportion and uses a one-year window off EU regulated markets", () => {
    const realized = [real(10, 1, "2026-03-01", 10, -1_000)];
    const buys = [buy(1, "2025-01-01", 10), buy(2, "2026-11-01", 4)];
    expect(washSales(lossSales(realized, eu), buys, realized, t("2026-12-31"))).toEqual([]);
    const [d] = washSales(
      lossSales(realized, () => true),
      buys,
      realized,
      t("2026-12-31"),
    );
    expect(d).toMatchObject({ windowMonths: 12, deferredCents: -40_000, pendingCents: -40_000 });
  });
});

describe("yearly estimate", () => {
  it("nets gains and losses, offsets 25% of dividends and carries the rest", () => {
    const years = taxYears({
      realized: [real(1, 1, "2025-05-01", 1, -2_000), real(2, 2, "2026-05-01", 1, 3_000)],
      deferrals: [],
      dividends: [{ at: t("2025-06-01"), grossCents: 400_000, withholdingCents: 76_000 }],
    });
    const [y25, y26] = years;
    // 2025: a 2,000 loss takes 25% of 4,000 of dividends; 1,000 carries.
    expect(y25).toMatchObject({
      year: 2025,
      crossOffsetCents: 100_000,
      carryOutCents: 100_000,
      baseCents: 300_000,
      withheldCents: 76_000,
    });
    expect(y25?.taxCents).toBe(57_000);
    // 2026: the carried 1,000 comes off a 3,000 gain.
    expect(y26).toMatchObject({ year: 2026, carriedUsedCents: 100_000, baseCents: 200_000 });
  });

  it("moves a deferred loss to the year it is released", () => {
    const realized = [real(10, 1, "2026-03-01", 10, -500), real(11, 2, "2027-02-01", 10, 500)];
    const buys = [buy(1, "2025-06-01", 10), buy(2, "2026-03-20", 10)];
    const deferrals = washSales(
      lossSales(realized, () => false),
      buys,
      realized,
      t("2027-06-01"),
    );
    const [y26, y27] = taxYears({ realized, deferrals, dividends: [] });
    expect(y26).toMatchObject({ lossesCents: 0, deferredCents: -50_000, baseCents: 0 });
    expect(y27).toMatchObject({ gainsCents: 50_000, releasedCents: -50_000, baseCents: 0 });
  });
});
