import { describe, expect, it } from "vitest";
import { universe } from "@/test/invest-fixtures";
import { buildBaseline } from "../baseline";
import { checkExplanation, figuresGrounded, isEmpty, withExplanation } from "./claims";
import { headlineEvidence, instrumentEvidence, registryOf } from "./evidence";
import type { ExplainAnswer } from "./schema";
import { baselinePlan, MAX_REASON_CHARS } from "./validate";

const { items, list } = universe();
const byId = new Map(list.map((s) => [s.listingId, s]));
const plan = baselinePlan(
  buildBaseline("moderate", list, { home: "EUR", jurisdiction: "ES" }),
  byId,
);
const registry = registryOf(
  instrumentEvidence({ ...items.wrld, kind: "core" }),
  headlineEvidence([
    { id: "N1", title: "Up", url: "https://news.example/a", publisher: null, publishedAt: 0 },
  ]),
);
const says = (text: string, ...cites: string[]) => ({ text, cites });

function answer(over: Partial<ExplainAnswer> = {}): ExplainAnswer {
  return {
    holdings: [
      { symbol: "wrld.xetra", claims: [says("It returned 12% in a year.", "S:WRLD.XETRA.ret1y")] },
      { symbol: "BOND.XETRA", claims: [says("It steadies the mix.")] },
      { symbol: "GOLD.XETRA", claims: [says("It moves apart from shares.")] },
    ],
    summary: [says("A balanced mix.")],
    continuity: [],
    proposals: [],
    ...over,
  };
}

describe("checkExplanation", () => {
  it("accepts claims that cite what they count on", () => {
    const { explanation, issues, notes } = checkExplanation(answer(), plan, registry);
    expect(issues).toEqual([]);
    expect(notes).toEqual([]);
    expect(explanation.holdings.size).toBe(3);
  });

  it("drops a number without a known fact, and asks for it again", () => {
    const { explanation, issues } = checkExplanation(
      answer({ summary: [says("It will return 9%.", "N404"), says("A balanced mix.")] }),
      plan,
      registry,
    );
    expect(explanation.summary.map((c) => c.text)).toEqual(["A balanced mix."]);
    expect(issues.map((i) => i.code)).toEqual(["uncited_number"]);
  });

  it("ignores instruments outside the plan and names holdings left without a reason", () => {
    const { explanation, issues, notes } = checkExplanation(
      answer({ holdings: [{ symbol: "PUMP.AS", claims: [says("Buy it.")] }] }),
      plan,
      registry,
    );
    expect(explanation.holdings.size).toBe(0);
    expect(notes).toEqual([{ code: "dropped_symbol", symbol: "PUMP.AS" }]);
    expect(issues.filter((i) => i.code === "missing_reason")).toHaveLength(3);
  });
});

describe("isEmpty", () => {
  const only = (over: Partial<ExplainAnswer>) =>
    checkExplanation(answer({ holdings: [], summary: [], ...over }), plan, registry);

  it("keeps an explanation of which only what changed is left", () => {
    expect(isEmpty(only({}).explanation)).toBe(true);
    const { explanation, issues } = only({ continuity: [says("Gold came in.")] });
    expect(isEmpty(explanation)).toBe(false);
    expect(withExplanation(plan, explanation, (id) => byId.get(id))).toMatchObject({
      summary: null,
      continuity: "Gold came in.",
    });
    // The rest is still asked for.
    expect(new Set(issues.map((i) => i.code))).toEqual(
      new Set(["missing_reason", "missing_summary"]),
    );
  });
});

describe("withExplanation", () => {
  it("adds words, cited statistics and sources, and never moves a weight", () => {
    const long = `Wide‮${"x".repeat(900)}`;
    const { explanation } = checkExplanation(
      answer({
        holdings: [
          {
            symbol: "WRLD.XETRA",
            claims: [
              says("It returned 12% in a year [S:WRLD.XETRA.ret1y].", "S:WRLD.XETRA.ret1y", "N1"),
              says(long),
              says(long),
            ],
          },
        ],
      }),
      plan,
      registry,
    );
    const told = withExplanation(plan, explanation, (id) => byId.get(id));
    expect(told.holdings.map((h) => [h.symbol, h.weightBps])).toEqual(
      plan.holdings.map((h) => [h.symbol, h.weightBps]),
    );
    expect(told.cashBps).toBe(plan.cashBps);
    const world = told.holdings[0];
    expect(world?.stats.map((s) => s.key)).toEqual(["ret1y"]);
    expect(world?.sources.map((s) => s.url)).toEqual(["https://news.example/a"]);
    expect(world?.reason).toMatch(/^It returned 12% in a year\. Wide/);
    expect(world?.reason?.length).toBeLessThanOrEqual(MAX_REASON_CHARS);
    expect(world?.reason).not.toContain("‮");
    expect(told.holdings[1]?.reason).toBeNull();
  });
});

describe("figuresGrounded", () => {
  const facts = [{ text: "euro yields: 10y 3.14%, 1m +0.20pp" }, { text: "breadth: 1,250 of 2.5" }];

  it("accepts a figure from a cited fact, rounded or in the other decimal style", () => {
    for (const ok of ["At 3.14%", "Un 3,1 % a 10 años", "About 3%", "1.250 funds", "Calm."]) {
      expect(figuresGrounded(ok, facts), ok).toBe(true);
    }
  });

  it("tells a rise from a fall when both are written with a sign", () => {
    const fell = [{ text: "10-year yield 3.1%, 1m change -0.25pp" }];
    expect(figuresGrounded("It moved -0.25 points.", fell)).toBe(true);
    expect(figuresGrounded("It moved \u22120,25 points.", fell)).toBe(true);
    expect(figuresGrounded("It fell 0.25 points, on 10-year bonds.", fell)).toBe(true);
    expect(figuresGrounded("It moved +0.25 points.", fell)).toBe(false);
    expect(figuresGrounded("Between 2-3%.", [{ text: "from 2% to 3%" }])).toBe(true);
  });

  it("refuses one that no cited fact has", () => {
    for (const bad of ["At 3.2%", "It could gain 12%", "3.14% and 40%"]) {
      expect(figuresGrounded(bad, facts), bad).toBe(false);
    }
    expect(figuresGrounded("At 3.14%", [])).toBe(false);
  });
});
