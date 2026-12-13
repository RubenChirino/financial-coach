import { describe, expect, it } from "vitest";
import { stats, universe } from "@/test/invest-fixtures";
import { type BaselineOptions, buildBaseline } from "../baseline";
import type { Tier } from "../types";
import {
  type CandidateSource,
  momentumScore,
  rankSatellites,
  selectCandidates,
} from "./candidates";

const ES: BaselineOptions = { home: "EUR", jurisdiction: "ES" };
const { items, list } = universe();

const select = (tier: Tier, from: readonly CandidateSource[] = list, max?: number) =>
  selectCandidates(tier, from, buildBaseline(tier, from, ES), ES, max);
const symbols = (rows: readonly { symbol: string }[]) => rows.map((r) => r.symbol);
const withHeld = (symbol: string) =>
  list.map((i) => (i.symbol === symbol ? { ...i, held: true } : i));

describe("selectCandidates", () => {
  it("offers each core sleeve's baseline fund plus same-exposure alternatives, never hedged equity", () => {
    const core = select("moderate").filter((c) => c.kind === "core");
    expect(symbols(core)).toEqual([
      "WRLD.XETRA",
      "WRL2.XETRA",
      "BOND.XETRA",
      "BND2.XETRA",
      "GOLD.XETRA",
    ]);
    expect(symbols(core.filter((c) => c.baseline))).toEqual([
      "WRLD.XETRA",
      "BOND.XETRA",
      "GOLD.XETRA",
    ]);
    // The cheapest equity fund, but hedged: equities keep their currency risk.
    expect(symbols(core)).not.toContain(items.hedged.symbol);
    expect(core.find((c) => c.symbol === "WRL2.XETRA")).toMatchObject({
      sleeve: "core_equity",
      exposure: "eq_global",
    });
  });

  it("offers no satellites in a tier that has none", () => {
    expect(select("conservative").some((c) => c.sleeve === "satellite")).toBe(false);
  });

  it("ranks satellites by risk-adjusted momentum and leaves out those without a year of data", () => {
    const satellites = select("moderate").filter((c) => c.sleeve === "satellite");
    // TECH: 30% over 20% volatility beats ASML: 40% over 32%.
    expect(symbols(satellites)).toEqual(["TECH.XETRA", "ASML.AS"]);
    expect(satellites.map((c) => c.kind)).toEqual(["thematic", "stock"]);
  });

  it("puts satellites the user holds first, even without a year of data", () => {
    const satellites = select("moderate", withHeld("NEWC.AS")).filter(
      (c) => c.sleeve === "satellite",
    );
    expect(symbols(satellites)).toEqual(["NEWC.AS", "TECH.XETRA", "ASML.AS"]);
  });

  it("skips listings that can't be recommended", () => {
    const blocked = list.map((i) =>
      i.symbol === "TECH.XETRA" ? { ...i, blocked: "leveraged" as const } : i,
    );
    expect(symbols(select("moderate", blocked))).not.toContain("TECH.XETRA");
  });

  it("leaves out instruments without a current price unless the user holds them", () => {
    const stale = (symbol: string, held = false) =>
      list.map((i) => (i.symbol === symbol ? { ...i, fresh: false, held } : i));
    expect(symbols(select("moderate", stale("TECH.XETRA")))).not.toContain("TECH.XETRA");
    expect(symbols(select("moderate", stale("WRL2.XETRA")))).not.toContain("WRL2.XETRA");
    expect(symbols(select("moderate", stale("TECH.XETRA", true)))).toContain("TECH.XETRA");
  });

  it("stops at the maximum, core sleeves first", () => {
    expect(symbols(select("moderate", list, 3))).toEqual([
      "WRLD.XETRA",
      "WRL2.XETRA",
      "BOND.XETRA",
    ]);
  });
});

describe("rankSatellites", () => {
  it("breaks ties by momentum only while that factor is on", () => {
    expect(symbols(rankSatellites(list))).toEqual(["TECH.XETRA", "ASML.AS"]);
    expect(symbols(rankSatellites(list, new Set(["momentum"])))).toEqual(["ASML.AS", "TECH.XETRA"]);
  });

  it("never looks at holdings, so news fetched for the top names reveals none", () => {
    const plain = symbols(rankSatellites(list));
    expect(symbols(rankSatellites(withHeld("ASML.AS")))).toEqual(plain);
    expect(plain).toEqual(["TECH.XETRA", "ASML.AS"]);
  });
});

describe("momentumScore", () => {
  it("is the year's return over its volatility", () => {
    expect(momentumScore(stats(0.3, 0.2))).toBeCloseTo(1.5);
  });

  it("is null without a year of data or a usable volatility", () => {
    expect(momentumScore(null)).toBeNull();
    expect(momentumScore(stats(0.3, 0.2, 120))).toBeNull();
    expect(momentumScore(stats(0.3, 0))).toBeNull();
  });
});
