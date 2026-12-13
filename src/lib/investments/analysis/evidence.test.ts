import { describe, expect, it } from "vitest";
import { source } from "@/test/invest-fixtures";
import {
  headlineEvidence,
  instrumentEvidence,
  planEvidence,
  registryOf,
  resolveCites,
  withoutInlineIds,
} from "./evidence";

const asml = {
  ...source({
    symbol: "ASML.AS",
    vehicle: "stock",
    fundamentals: { asOf: "2026-06-30", roe: 0.4 } as never,
  }),
  kind: "stock" as const,
};
const registry = registryOf(
  instrumentEvidence(asml),
  headlineEvidence([
    { id: "N12", title: "Orders up", url: "https://x.example", publisher: null, publishedAt: 0 },
  ]),
);

describe("evidence", () => {
  it("gives each fact an id by kind", () => {
    const ids = instrumentEvidence(asml).map((e) => e.id);
    expect(ids).toContain("S:ASML.AS.ret1y");
    expect(ids).toContain("F:ASML.AS.roe");
    expect(ids.every((id) => /^[SFQ]:ASML\.AS\.\w+$/.test(id))).toBe(true);
  });

  it("resolves citations forgivingly, once each, and counts the invented ones", () => {
    const { found, unknown } = resolveCites(
      ["[s:asml.as.ret1y]", "F:ASML.AS.ret1y", " N12 ", "N99", "S:ASML.AS.magic"],
      registry,
    );
    expect(found.map((e) => e.id)).toEqual(["S:ASML.AS.ret1y", "N12"]);
    expect(unknown).toBe(2);
  });

  it("takes bracketed ids out of prose and leaves other brackets", () => {
    expect(withoutInlineIds("It rose [S:ASML.AS.ret1y, N12]. Gold (a hedge) fell (N3).")).toBe(
      "It rose. Gold (a hedge) fell.",
    );
    expect(withoutInlineIds("It rose [n12, s:asml.as.ret1y].")).toBe("It rose.");
  });

  it("states the plan's weights and what changed", () => {
    const facts = planEvidence({
      tier: "moderate",
      holdings: [{ listingId: 1, symbol: "AAA.AS", weightBps: 6_050 }],
      cashBps: 300,
      risk: null,
      previous: new Map([
        ["AAA.AS", 5_000],
        ["OLD.AS", 1_000],
      ]),
    });
    expect(facts.map((f) => [f.id, f.text])).toEqual([
      ["R:moderate.AAA.AS.weight", "AAA.AS is 60.5% of the plan"],
      ["R:moderate.cash", "cash is 3% of the plan"],
      ["R:moderate.cash.change", "cash goes from 40% to 3%"],
      ["R:moderate.AAA.AS.change", "AAA.AS goes from 50% to 60.5%"],
      ["R:moderate.OLD.AS.change", "OLD.AS goes from 10% to 0%"],
    ]);
  });
});
