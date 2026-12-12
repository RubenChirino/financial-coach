import { describe, expect, it } from "vitest";
import { budgeted, CallBudget, callsAvailable, refreshRank, withBudget } from "./budget";
import { ProviderError } from "./http";
import type { MarketDataProvider, ProviderUsage } from "./market-data";

function fakeProvider(usage: ProviderUsage | null | Error = null) {
  const calls: string[] = [];
  const p: MarketDataProvider = {
    id: "fake",
    usage: async () => {
      if (usage instanceof Error) throw usage;
      return usage;
    },
    dailyBars: async (s) => {
      calls.push(`bars:${s}`);
      return [];
    },
    intraday: async () => [],
    quotes: async (symbols) => {
      calls.push(`quotes:${symbols.join(",")}`);
      return new Map();
    },
    splits: async (s) => {
      calls.push(`splits:${s}`);
      return [];
    },
    dividends: async (s) => {
      calls.push(`divs:${s}`);
      return [];
    },
    search: async () => [],
  };
  return { p, calls };
}

const NOW = Date.parse("2026-12-12T10:00:00Z");

describe("callsAvailable", () => {
  it("is today's allowance plus extra calls, minus what was spent and a reserve", () => {
    // Free: 20 a day, reserve 2.
    expect(
      callsAvailable({ used: 5, dailyLimit: 20, extra: 0, day: "2026-12-12" }, "2026-12-12"),
    ).toBe(13);
    // Paid: reserve is 10% of the limit.
    expect(
      callsAvailable({ used: 0, dailyLimit: 100_000, extra: 500, day: "2026-12-12" }, "2026-12-12"),
    ).toBe(90_500);
  });

  it("treats a counter from another day as reset", () => {
    expect(
      callsAvailable({ used: 20, dailyLimit: 20, extra: 0, day: "2026-12-11" }, "2026-12-12"),
    ).toBe(18);
  });

  it("never goes below zero, and is null when usage is unknown", () => {
    expect(
      callsAvailable({ used: 20, dailyLimit: 20, extra: 0, day: "2026-12-12" }, "2026-12-12"),
    ).toBe(0);
    expect(callsAvailable(null, "2026-12-12")).toBeNull();
  });
});

describe("withBudget", () => {
  it("charges before calling and refuses, uncharged, a call the budget can't cover", async () => {
    const { p, calls } = fakeProvider();
    const budget = new CallBudget(3);
    const b = withBudget(p, budget);
    await b.dailyBars("A.XETRA", "2026-01-01");
    await b.quotes(["A.XETRA", "B.XETRA", "A.XETRA"]);
    expect(budget.left).toBe(0);
    expect(budget.used).toBe(3);
    await expect(b.splits("A.XETRA")).rejects.toMatchObject({ code: "rate_limited" });
    expect(() => budget.take(1, "x")).toThrow(ProviderError);
    expect(calls).toEqual(["bars:A.XETRA", "quotes:A.XETRA,B.XETRA"]);
  });
});

describe("budgeted", () => {
  it("wraps the provider when usage is known", async () => {
    const { p } = fakeProvider({ used: 15, dailyLimit: 20, extra: 0, day: "2026-12-12" });
    const run = await budgeted(p, NOW);
    expect(run.budget?.left).toBe(3);
    await run.provider.dailyBars("A", "2026-01-01");
    expect(run.budget?.left).toBe(2);
  });

  it("goes unbudgeted when usage fails or isn't reported", async () => {
    const failing = await budgeted(fakeProvider(new Error("down")).p, NOW);
    expect(failing.budget).toBeNull();
    const unknown = await budgeted(fakeProvider(null).p, NOW);
    expect(unknown.budget).toBeNull();
  });
});

describe("small plans", () => {
  it("flags a daily limit of 1,000 or less, and nests budgets instead of stacking them", async () => {
    const free = await budgeted(
      fakeProvider({ used: 0, dailyLimit: 20, extra: 0, day: "2026-12-12" }).p,
      NOW,
    );
    expect(free.budget?.smallPlan).toBe(true);
    const again = await budgeted(free.provider, NOW);
    expect(again.budget).toBe(free.budget);
    expect(again.provider).toBe(free.provider);
    const paid = await budgeted(
      fakeProvider({ used: 0, dailyLimit: 100_000, extra: 0, day: "2026-12-12" }).p,
      NOW,
    );
    expect(paid.budget?.smallPlan).toBe(false);
    expect(new CallBudget(5).smallPlan).toBe(false);
  });
});

describe("refreshRank", () => {
  it("puts holdings and core sleeves before proxies and satellites", () => {
    const order = [
      { sleeve: "satellite", held: false },
      { sleeve: null, held: false },
      { sleeve: "real_assets", held: false },
      { sleeve: "core_equity", held: false },
      { sleeve: "satellite", held: true },
      { sleeve: "core_equity", held: false, secondary: true },
    ].sort((a, b) => refreshRank(a) - refreshRank(b));
    expect(order.map((o) => `${o.sleeve}:${o.held}`)).toEqual([
      "satellite:true",
      "core_equity:false",
      "real_assets:false",
      "null:false",
      "satellite:false",
      "core_equity:false",
    ]);
  });
});
