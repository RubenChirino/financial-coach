import { describe, expect, it } from "vitest";
import {
  assumptionsWithout,
  bondReturnPct,
  DEFAULT_SLEEVE_ASSUMPTIONS,
  liveReturns,
  resolveCma,
} from "./cma";
import type { MacroSnapshot } from "./macro/lines";

const at = (value: number, day = "2026-12-11") => ({
  value,
  day,
  monthAgo: null,
  low1y: value,
  high1y: value,
});
const MACRO: MacroSnapshot = {
  estr: at(1.9),
  ea_aaa_2y: at(2),
  ea_aaa_10y: at(3, "2026-12-10"),
  us_breakeven_10y: at(2.3),
  us_ig_oas: at(1),
};

describe("bondReturnPct", () => {
  it("reads the curve at the fund's duration, between 2 and 10 years", () => {
    expect(bondReturnPct("bond_eur_gov_short", MACRO)).toBeCloseTo(2);
    expect(bondReturnPct("bond_eur_gov", MACRO)).toBeCloseTo(2.625);
    // Half of the spread survives defaults.
    expect(bondReturnPct("bond_eur_corp", MACRO)).toBeCloseTo(2 + 2.5 / 8 + 0.5);
  });

  it("is null without the curve or for something that isn't a euro bond fund", () => {
    expect(bondReturnPct("bond_eur_gov", {})).toBeNull();
    expect(bondReturnPct("eq_global", MACRO)).toBeNull();
    expect(bondReturnPct("bond_eur_gov_short", { ea_aaa_10y: at(3) })).toBeNull();
  });
});

describe("liveReturns", () => {
  it("builds every sleeve from today's rates, dated by the oldest", () => {
    const live = liveReturns(MACRO, "EUR")!;
    expect(live.returnBps).toEqual({
      cash: 190,
      fixed_income: Math.round((2 + 4.5 / 8 + 0.1) * 100),
      core_equity: 650,
      satellite: 700,
      real_assets: 230,
    });
    expect(live.asOf).toBe("2026-12-10");
  });

  it("leaves out a sleeve without data, and other currencies altogether", () => {
    expect(liveReturns({ estr: at(1.9) }, "EUR")!.returnBps).toEqual({ cash: 190 });
    expect(liveReturns(MACRO, "USD")).toBeNull();
    expect(liveReturns({}, "EUR")).toBeNull();
  });
});

describe("resolveCma with live rates", () => {
  it("puts rates over the defaults and the user's numbers over both", () => {
    const live = liveReturns({ estr: at(1.9) }, "EUR");
    const cma = resolveCma(null, null, live);
    expect(cma).toMatchObject({ source: "live", asOf: "2026-12-11" });
    expect(cma.sleeves.cash).toEqual({
      returnBps: 190,
      volBps: DEFAULT_SLEEVE_ASSUMPTIONS.cash.volBps,
    });
    expect(cma.sleeves.core_equity).toEqual(DEFAULT_SLEEVE_ASSUMPTIONS.core_equity);
    const own = resolveCma(JSON.stringify({ sleeves: { cash: { returnBps: 100 } } }), null, live);
    expect(own.sleeves.cash.returnBps).toBe(100);
    expect(own.source).toBe("custom");
    // The only live return was replaced, so no rate is behind these numbers.
    expect(own.liveAsOf).toBeNull();
    const inflationOnly = resolveCma(null, 300, live);
    expect(inflationOnly).toMatchObject({ source: "custom", liveAsOf: "2026-12-11" });
    expect(resolveCma(null, null).liveAsOf).toBeNull();
    // What an empty field falls back to ignores the user's own numbers.
    expect(assumptionsWithout(live).cash.returnBps).toBe(190);
  });
});
