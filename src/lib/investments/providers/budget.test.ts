import { describe, expect, it } from "vitest";
import { budgeted, CallBudget, callsAvailable, refreshRank, reserveOf, withBudget } from "./budget";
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
  it("is today's allowance plus extra calls, minus what was spent", () => {
    expect(
      callsAvailable({ used: 5, dailyLimit: 20, extra: 0, day: "2026-12-12" }, "2026-12-12"),
    ).toBe(15);
    expect(
      callsAvailable({ used: 0, dailyLimit: 100_000, extra: 500, day: "2026-12-12" }, "2026-12-12"),
    ).toBe(100_500);
  });

  it("keeps a tenth of the day for page opens, and never less than two calls", () => {
    expect(reserveOf(20)).toBe(2);
    expect(reserveOf(100_000)).toBe(10_000);
  });

  it("treats a counter from another day as reset", () => {
    expect(
      callsAvailable({ used: 20, dailyLimit: 20, extra: 0, day: "2026-12-11" }, "2026-12-12"),
    ).toBe(20);
  });

  it("doesn't know what's left when today's count is missing", () => {
    const usage = { used: null, dailyLimit: 20, extra: 0, day: "2026-12-12" };
    expect(callsAvailable(usage, "2026-12-12")).toBeNull();
    expect(callsAvailable({ ...usage, day: null }, "2026-12-12")).toBeNull();
    expect(callsAvailable({ ...usage, day: "2026-12-11" }, "2026-12-12")).toBe(20);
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

  it("keeps the day's own count when a later lookup fails", async () => {
    const { p, calls } = fakeProvider({ used: 10, dailyLimit: 20, extra: 0, day: "2026-12-12" });
    const first = await budgeted(p, NOW);
    await first.provider.dailyBars("A", "2026-01-01");
    for (const usage of [
      async () => null,
      async () => {
        throw new ProviderError("unavailable", "down");
      },
    ]) {
      p.usage = usage;
      const later = await budgeted(p, NOW);
      expect(later.budget?.smallPlan).toBe(true);
      expect(later.budget?.left).toBe(7);
      expect((await budgeted(p, NOW, { useReserve: true })).budget?.left).toBe(9);
    }
    expect(calls).toEqual(["bars:A"]);
    // Another day's count says nothing about today's.
    expect((await budgeted(p, NOW + 86_400_000)).budget).toBeNull();
  });

  it("adds no calls on a report that can't show they were bought", async () => {
    const now: ProviderUsage = { used: 100, dailyLimit: 20, extra: 100, day: "2026-12-12" };
    const { p } = fakeProvider(now);
    const left = async () => (await budgeted(p, NOW, { useReserve: true })).budget?.left;
    expect(await left()).toBe(20);
    // Neither the count nor the extra calls, then the extra calls again.
    Object.assign(now, { used: null, extra: 0 });
    expect(await left()).toBe(20);
    now.extra = 100;
    expect(await left()).toBe(20);
    // Bought for real: the count says so.
    Object.assign(now, { used: 100, extra: 150 });
    expect(await left()).toBe(70);
  });

  it("follows the plan, not a made-up count, when the report has no count", async () => {
    const now: ProviderUsage = { used: 15, dailyLimit: 20, extra: 0, day: "2026-12-12" };
    const { p } = fakeProvider(now);
    expect((await budgeted(p, NOW)).budget?.left).toBe(3);
    now.used = null;
    expect((await budgeted(p, NOW)).budget?.left).toBe(3);
    // With no count at all the whole day is the limit, and the plan is still a small one.
    const { p: fresh } = fakeProvider(now);
    const run = await budgeted(fresh, NOW);
    expect([run.budget?.left, run.budget?.smallPlan]).toEqual([18, true]);
  });
});

describe("one count per account", () => {
  const usage = { used: 10, dailyLimit: 20, extra: 0, day: "2026-12-12" };

  it("lets overlapping runs spend the day's calls only once", async () => {
    const { p, calls } = fakeProvider(usage);
    // Both read the same usage before either spends anything.
    const [a, b] = await Promise.all([budgeted(p, NOW), budgeted(p, NOW)]);
    const asks = [a, b].flatMap(({ provider }) =>
      Array.from({ length: 8 }, (_, i) => provider.dailyBars(`S${i}`, "2026-01-01")),
    );
    const refused = (await Promise.allSettled(asks)).filter((r) => r.status === "rejected");
    expect(calls).toHaveLength(8);
    expect(refused).toHaveLength(8);
    // The provider's count lags behind: a later run still knows what was spent.
    expect((await budgeted(p, NOW)).budget?.left).toBe(0);
  });

  it("is shared by providers that name the same account, and starts again each day", async () => {
    const named = () => ({ ...fakeProvider(usage).p, account: "test-shared" });
    const first = await budgeted(named(), NOW);
    await first.provider.quotes(["A", "B", "C"]);
    expect((await budgeted(named(), NOW)).budget?.left).toBe(5);
    expect((await budgeted(named(), NOW + 86_400_000)).budget?.left).toBe(18);
  });

  it("follows the provider down when calls were spent elsewhere, and up when more are bought", async () => {
    const now = { ...usage };
    const { p } = fakeProvider(now);
    expect((await budgeted(p, NOW)).budget?.left).toBe(8);
    now.used = 15;
    expect((await budgeted(p, NOW)).budget?.left).toBe(3);
    now.extra = 100;
    expect((await budgeted(p, NOW)).budget?.left).toBe(103);
  });

  it("keeps the reserve from background runs and lets a page open spend it", async () => {
    const { p } = fakeProvider({ ...usage, used: 18 });
    const background = await budgeted(p, NOW);
    await expect(background.provider.dailyBars("A", "2026-01-01")).rejects.toMatchObject({
      code: "rate_limited",
    });
    const page = await budgeted(p, NOW, { useReserve: true });
    await page.provider.dailyBars("A", "2026-01-01");
    expect(page.budget?.left).toBe(1);
  });

  it("gives calls that got no answer back to the account, not to the run that made them", async () => {
    const { p } = fakeProvider(usage);
    p.dailyBars = async () => {
      throw new ProviderError("unavailable", "down");
    };
    const run = await budgeted(p, NOW);
    for (let i = 0; i < 8; i++) {
      await expect(run.provider.dailyBars("A", "2026-01-01")).rejects.toMatchObject({
        code: "unavailable",
      });
    }
    await expect(run.provider.dailyBars("A", "2026-01-01")).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect((await budgeted(p, NOW)).budget?.left).toBe(8);
  });
});

describe("calls that come back", () => {
  const usage = { used: 0, dailyLimit: 20, extra: 0, day: "2026-12-12" };
  const down = () => new ProviderError("unavailable", "down");
  const all = { useReserve: true };

  /** A provider whose history calls wait until the test ends them. */
  function waiting(reported: ProviderUsage) {
    const { p } = fakeProvider(reported);
    const ends: { ok: () => void; fail: () => void }[] = [];
    p.dailyBars = () =>
      new Promise((resolve, reject) => {
        ends.push({ ok: () => resolve([]), fail: () => reject(down()) });
      });
    return { p, ends };
  }

  it("restores a call that failed when nothing else was spent", async () => {
    const { p, ends } = waiting(usage);
    const a = await budgeted(p, NOW, all);
    const call = a.provider.dailyBars("A", "2026-01-01");
    await budgeted(p, NOW, all);
    ends[0]?.fail();
    await expect(call).rejects.toMatchObject({ code: "unavailable" });
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(20);
  });

  it("never gives back more than the provider reported meanwhile", async () => {
    const now = { ...usage };
    const { p, ends } = waiting(now);
    // Allowed the whole day, and reading the shared count without a new report.
    const other = await budgeted(p, NOW, all);
    const a = await budgeted(p, NOW, all);
    const call = a.provider.dailyBars("A", "2026-01-01");
    expect(other.budget?.left).toBe(19);
    now.used = 3;
    await budgeted(p, NOW, all);
    expect(other.budget?.left).toBe(17);
    ends[0]?.fail();
    await expect(call).rejects.toMatchObject({ code: "unavailable" });
    expect(other.budget?.left).toBe(17);
  });

  it("doesn't give back a call that started after the report with one from before it", async () => {
    const now = { ...usage };
    const { p, ends } = waiting(now);
    const a = await budgeted(p, NOW, all);
    const before = a.provider.dailyBars("A", "2026-01-01");
    now.used = 3;
    const b = await budgeted(p, NOW, all);
    const after = b.provider.dailyBars("B", "2026-01-01");
    ends[0]?.fail();
    await expect(before).rejects.toMatchObject({ code: "unavailable" });
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(16);
    ends[1]?.ok();
    await after;
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(16);
  });

  it("still gives back the later call when it is the one that fails", async () => {
    const now = { ...usage };
    const { p, ends } = waiting(now);
    const a = await budgeted(p, NOW, all);
    const before = a.provider.dailyBars("A", "2026-01-01");
    now.used = 3;
    const b = await budgeted(p, NOW, all);
    const after = b.provider.dailyBars("B", "2026-01-01");
    ends[1]?.fail();
    await expect(after).rejects.toMatchObject({ code: "unavailable" });
    ends[0]?.ok();
    await before;
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(17);
  });

  it("doesn't lend a call a later call's refund when the same report comes twice", async () => {
    const now = { ...usage, used: 5 };
    const { p, ends } = waiting(now);
    let refuse = () => {};
    p.quotes = () =>
      new Promise((_, reject) => {
        refuse = () => reject(new ProviderError("rate_limited", "quota", { status: 402 }));
      });
    const a = await budgeted(p, NOW, all);
    const batch = a.provider.quotes(Array.from({ length: 15 }, (_, i) => `S${i}`));
    // The report leaves nothing to give back: the batch has been counted.
    now.used = 20;
    await budgeted(p, NOW, all);
    now.extra = 14;
    const b = await budgeted(p, NOW, all);
    expect(b.budget?.left).toBe(14);
    const later = b.provider.dailyBars("B", "2026-01-01");
    await budgeted(p, NOW, all);
    refuse();
    await expect(batch).rejects.toMatchObject({ status: 402 });
    ends[0]?.ok();
    await later;
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(13);
  });

  it("shares what a report leaves room for between the calls under way", async () => {
    const now = { ...usage };
    const { p, ends } = waiting(now);
    const run = await budgeted(p, NOW, all);
    const calls = ["A", "B", "C"].map((s) => run.provider.dailyBars(s, "2026-01-01"));
    // Two of the three have been counted: only one can still come back.
    now.used = 2;
    await budgeted(p, NOW, all);
    for (const end of ends) end.fail();
    await Promise.allSettled(calls);
    now.used = 0;
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(18);
  });

  it("gives back a batch the provider refused for lack of calls, up to what it then reports", async () => {
    const now = { ...usage, used: 5 };
    const { p } = fakeProvider(now);
    const refusal = new ProviderError("rate_limited", "quota reached", { status: 402 });
    p.quotes = async () => {
      throw refusal;
    };
    const run = await budgeted(p, NOW, all);
    const symbols = Array.from({ length: 15 }, (_, i) => `S${i}`);
    await expect(run.provider.quotes(symbols)).rejects.toBe(refusal);
    // Not to the run itself, which would ask again without end.
    expect(run.budget?.left).toBe(0);
    now.used = 6;
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(14);
  });

  it("stops asking after a refusal for lack of calls, until a count says there are some", async () => {
    const now: ProviderUsage = { ...usage };
    const { p } = fakeProvider(now);
    const left = async () => (await budgeted(p, NOW, all)).budget?.left;
    expect(await left()).toBe(20);
    let asked = 0;
    p.dailyBars = async () => {
      asked++;
      throw new ProviderError("rate_limited", "quota reached", { status: 402 });
    };
    now.used = null;
    for (let i = 0; i < 3; i++) {
      const run = await budgeted(p, NOW, all);
      await expect(run.provider.dailyBars("A", "2026-01-01")).rejects.toThrow();
    }
    expect(asked).toBe(1);
    expect(await left()).toBe(0);
    now.used = 5;
    expect(await left()).toBe(15);
  });

  it("keeps the charge of a call refused for going too fast", async () => {
    const { p } = fakeProvider(usage);
    p.dailyBars = async () => {
      throw new ProviderError("rate_limited", "slow down", { status: 429 });
    };
    const run = await budgeted(p, NOW, all);
    await expect(run.provider.dailyBars("A", "2026-01-01")).rejects.toMatchObject({ status: 429 });
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(19);
  });

  it("keeps the quote requests that were answered before one failed", async () => {
    const { p } = fakeProvider(usage);
    const asked: number[] = [];
    p.quotes = async (symbols) => {
      asked.push(symbols.length);
      if (asked.length === 2) throw down();
      return new Map();
    };
    const run = await budgeted(p, NOW, all);
    const symbols = Array.from({ length: 16 }, (_, i) => `S${i}`);
    await expect(run.provider.quotes(symbols)).rejects.toMatchObject({ code: "unavailable" });
    expect(asked).toEqual([15, 1]);
    expect((await budgeted(p, NOW, all)).budget?.left).toBe(5);
  });
});

describe("a new day", () => {
  const day = 86_400_000;

  it("keeps one count for runs that began before midnight and after it", async () => {
    const now = { used: 0, dailyLimit: 20, extra: 0, day: "2026-12-12" };
    const { p } = fakeProvider(now);
    const old = await budgeted(p, NOW, { useReserve: true });
    const fresh = await budgeted(p, NOW + day, { useReserve: true });
    await old.provider.dailyBars("A", "2026-01-01");
    expect(fresh.budget?.left).toBe(19);
  });

  it.each(["2026-12-13", null])(
    "isn't started again by a run that asks with yesterday's date (reported day: %s)",
    async (reported) => {
      const { p } = fakeProvider({ used: 0, dailyLimit: 20, extra: 0, day: reported });
      const today = await budgeted(p, NOW + day, { useReserve: true });
      await today.provider.quotes(["A", "B", "C"]);
      const late = await budgeted(p, NOW, { useReserve: true });
      expect(late.budget?.left).toBe(17);
      await late.provider.dailyBars("A", "2026-01-01");
      expect(today.budget?.left).toBe(16);
    },
  );

  it("doesn't take back a call from the day before", async () => {
    const { p } = fakeProvider({ used: 0, dailyLimit: 20, extra: 0, day: "2026-12-12" });
    let fail = () => {};
    p.dailyBars = () =>
      new Promise((_, reject) => {
        fail = () => reject(new ProviderError("unavailable", "down"));
      });
    const old = await budgeted(p, NOW, { useReserve: true });
    const call = old.provider.dailyBars("A", "2026-01-01");
    const fresh = await budgeted(p, NOW + day, { useReserve: true });
    fresh.budget?.take(1, "a call of the new day");
    fail();
    await expect(call).rejects.toMatchObject({ code: "unavailable" });
    expect((await budgeted(p, NOW + day, { useReserve: true })).budget?.left).toBe(19);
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
