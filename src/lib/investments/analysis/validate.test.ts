import { describe, expect, it } from "vitest";
import { source, universe } from "@/test/invest-fixtures";
import { type BaselineOptions, buildBaseline } from "../baseline";
import { TIER_SPECS } from "../tiers";
import { selectCandidates } from "./candidates";
import { baselinePlan } from "./validate";

const ES: BaselineOptions = { home: "EUR", jurisdiction: "ES" };
const { items, list } = universe();

describe("baselinePlan", () => {
  it("turns the baseline into holdings with default stats and the cash line as cash", () => {
    const baseline = buildBaseline("moderate", list, ES);
    const plan = baselinePlan(
      baseline,
      new Map([[items.wrld.listingId, { stats: items.wrld.stats, beta: 1 }]]),
    );
    expect(plan.origin).toBe("baseline");
    expect(plan.holdings.map((x) => x.symbol)).toEqual(["WRLD.XETRA", "BOND.XETRA", "GOLD.XETRA"]);
    expect(plan.cashBps).toBe(TIER_SPECS.moderate.cash.target);
    expect(plan.holdings[0]?.stats.map((s) => s.key)).toEqual([
      "ret1y",
      "ret3y",
      "vol1y",
      "maxDD",
      "ter",
    ]);
    // Without series data a fund still shows its TER.
    expect(plan.holdings[1]?.stats.map((s) => s.key)).toEqual(["ter"]);
  });
});

describe("tilts", () => {
  const usa = source({ symbol: "USA.XETRA", exposureKey: "eq_us", terBps: 7 });
  const jpn = source({ symbol: "JPN.XETRA", exposureKey: "eq_japan", terBps: 12 });
  const em = source({ symbol: "EMKT.XETRA", exposureKey: "eq_em", terBps: 18 });
  const short = source({
    symbol: "SHRT.XETRA",
    sleeve: "fixed_income",
    exposureKey: "bond_eur_gov_short",
    terBps: 10,
  });
  const all = [...list, usa, jpn, em, short];

  it("offers one tilt per exposure, never the anchor's own", () => {
    const baseline = buildBaseline("moderate", all, ES);
    const tilts = selectCandidates("moderate", all, baseline, ES).filter((c) => c.kind === "tilt");
    expect(tilts.map((c) => c.symbol).sort()).toEqual([
      "EMKT.XETRA",
      "JPN.XETRA",
      "SHRT.XETRA",
      "USA.XETRA",
    ]);
  });
});
