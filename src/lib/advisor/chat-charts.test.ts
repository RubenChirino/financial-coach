import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
// The portfolio the net-worth chart adds, as Home loads it.
const portfolio = vi.hoisted(() => ({
  value: {
    currency: null as string | null,
    valueCents: null as number | null,
    history: [] as { date: string; cents: number }[],
    historyKnown: true,
    historyFrom: null as string | null,
    unpriced: false,
  },
}));
vi.mock("@/lib/home/data", () => ({ loadHomePortfolio: async () => portfolio.value }));

const { goals, users } = await import("@/db/schema");
const { buildChatChart, messagesWithCharts } = await import("./chat-charts");
const { chartMarker } = await import("./chart-spec");
const { chartTool } = await import("./chart-tool");

const USER = 1;
const OTHER = 2;

/** A user's one bank account, empty and in euros. */
async function seedAccount(userId: number): Promise<number> {
  const { accounts, institutions, requisitions } = await import("@/db/schema");
  const [inst] = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: `INST-${userId}`, name: "Bank", logoUrl: null, country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await fixture.db
    .insert(requisitions)
    .values({
      userId,
      institutionId: inst!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "ref",
      link: null,
    })
    .returning({ id: requisitions.id });
  const [acc] = await fixture.db
    .insert(accounts)
    .values({
      userId,
      requisitionId: req!.id,
      providerAccountId: "ENC",
      ibanLast4: "1234",
      name: "Checking",
      ownerName: null,
      balanceCents: 0,
      currency: "EUR",
    })
    .returning({ id: accounts.id });
  return acc!.id;
}

let accountId = 0;

beforeAll(async () => {
  await fixture.db.insert(users).values([
    { id: USER, encryptionSalt: "s1" },
    { id: OTHER, encryptionSalt: "s2" },
  ]);
  await fixture.db.insert(goals).values([
    { userId: USER, title: "Trip", targetCents: 500_000, savedCents: 125_000 },
    { userId: OTHER, title: "Car", targetCents: 900_000, savedCents: 1_000 },
  ]);
  accountId = await seedAccount(USER);
});

describe("buildChatChart", () => {
  it("draws only the asking user's goals", async () => {
    const chart = await buildChatChart(USER, { kind: "goal_progress" }, "en");
    expect(chart.shape).toEqual({
      type: "bullets",
      items: [{ key: expect.any(String), label: "Trip", value: 125_000, target: 500_000 }],
    });
  });

  it("has nothing to draw for a category the user doesn't have", async () => {
    const chart = await buildChatChart(USER, { kind: "category_trend", category: "Nope" }, "es");
    expect(chart.shape).toBeNull();
  });
});

describe("messagesWithCharts", () => {
  it("redraws a stored chart from today's data and says so", async () => {
    const [user, reply] = await messagesWithCharts(
      USER,
      [
        { role: "user", content: `Show ${chartMarker({ kind: "goal_progress" })}` },
        { role: "assistant", content: `Here.\n\n${chartMarker({ kind: "goal_progress" })}` },
      ],
      "en",
    );
    // A user's text is never read for markers.
    expect(user?.parts).toHaveLength(1);
    expect(user?.parts[0]?.type).toBe("text");
    expect(reply?.parts.map((p) => p.type)).toEqual(["text", "chart"]);
    const chart = reply?.parts[1];
    expect(chart?.type === "chart" && chart.chart.redrawn).toBe(true);
  });
});

describe("messagesWithCharts when a chart can't be read", () => {
  it("keeps the text and the other charts", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { kind: "net_worth", months: 2 } as const;
    const load = vi.spyOn(portfolio, "value", "get").mockImplementation(() => {
      throw new Error("busy");
    });
    const [reply] = await messagesWithCharts(
      USER,
      [
        {
          role: "assistant",
          content: `Worth:\n\n${chartMarker(broken)}\n\nGoals:\n\n${chartMarker({ kind: "goal_progress" })}`,
        },
      ],
      "en",
    );
    load.mockRestore();
    expect(reply?.parts.map((p) => p.type)).toEqual(["text", "text", "chart"]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe("chartTool", () => {
  it("shows at most two charts a turn, and sends the model no figures", async () => {
    const t = chartTool(USER, "en");
    const run = () =>
      t.execute?.({ kind: "goal_progress" }, { toolCallId: "x", messages: [] } as never);
    const first = await run();
    await run();
    const third = await run();
    expect(first && "shape" in first && first.shape).not.toBeNull();
    expect(third && "refused" in third && third.refused).toBe("limit");

    const out = await t.toModelOutput?.({ output: first, input: {}, toolCallId: "x" } as never);
    expect(out).toEqual({
      type: "json",
      value: { kind: "goal_progress", shown: true, items: 1, partial: false },
    });
    expect(JSON.stringify(out)).not.toContain("125000");
  });
});

describe("spending trend", () => {
  it("draws spending as a positive amount next to income", async () => {
    const { transactions } = await import("@/db/schema");
    const tx = (externalId: string, amountCents: number) => ({
      userId: USER,
      accountId,
      externalId,
      bookingDate: new Date(),
      amountCents,
      currency: "EUR",
      merchantName: externalId,
      rawDescription: externalId,
      categoryId: null,
      needsReview: false,
    });
    await fixture.db.insert(transactions).values([tx("Pay", 200_000), tx("Rent", -50_000)]);
    const chart = await buildChatChart(USER, { kind: "spending_trend", months: 2 }, "en");
    expect(chart.shape?.type === "bars" && chart.shape.values.at(-1)).toEqual([200_000, 50_000]);
  });
});

describe("what a chart leaves out", () => {
  // No rate is fetched: a currency without a stored one stays unconverted.
  beforeAll(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
  });
  afterAll(() => vi.unstubAllGlobals());

  it("says spending was left out even when its category is past the top eight", async () => {
    const { categories, transactions } = await import("@/db/schema");
    const made = await fixture.db
      .insert(categories)
      .values(
        Array.from({ length: 9 }, (_, i) => ({
          slug: `c${i}`,
          nameEs: `C${i}`,
          nameEn: `C${i}`,
          icon: "x",
          color: "#000",
        })),
      )
      .returning({ id: categories.id });
    await fixture.db.insert(transactions).values(
      made.map((c, i) => ({
        userId: USER,
        accountId,
        externalId: `cat-${i}`,
        bookingDate: new Date(),
        amountCents: -(1_000 + i),
        // The last one in a currency with no stored rate: it converts to zero.
        currency: i === 8 ? "JPY" : "EUR",
        merchantName: `Shop ${i}`,
        rawDescription: `Shop ${i}`,
        categoryId: c.id,
        needsReview: false,
      })),
    );
    const chart = await buildChatChart(USER, { kind: "category_breakdown" }, "en");
    expect(chart.shape?.type === "list" && chart.shape.items).toHaveLength(8);
    expect(chart.unconverted).toEqual(["JPY"]);
  });

  it("says the forecast left out a subscription of unknown currency", async () => {
    const { recurringSubscriptions } = await import("@/db/schema");
    await fixture.db.insert(recurringSubscriptions).values({
      userId: USER,
      merchantName: "Mystery",
      seriesKey: "-mystery",
      averageAmountCents: 999,
      currency: null,
      frequencyDays: 30,
      lastSeenAt: new Date(),
    });
    const chart = await buildChatChart(USER, { kind: "forecast" }, "en");
    expect(chart.unconverted.length).toBeGreaterThan(0);
  });

  it("counts the portfolio in net worth, as Home does", async () => {
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const { transactions } = await import("@/db/schema");
    // Its own user, so no other test's payments move the line.
    const SAVER = 96;
    await fixture.db.insert(users).values({ id: SAVER, encryptionSalt: "s96" });
    await fixture.db.insert(transactions).values({
      userId: SAVER,
      accountId: await seedAccount(SAVER),
      externalId: "worth",
      bookingDate: new Date(Date.now() - 3 * 86_400_000),
      amountCents: 1_000,
      currency: "EUR",
      rawDescription: "worth",
      needsReview: false,
    });
    const without = await buildChatChart(SAVER, { kind: "net_worth", months: 2 }, "en");
    portfolio.value = {
      currency: "EUR",
      valueCents: 70_000,
      history: [5, 4, 3, 2, 1, 0].map((ago) => ({ date: day(ago), cents: 70_000 })),
      historyKnown: true,
      historyFrom: day(5),
      unpriced: false,
    };
    const withIt = await buildChatChart(SAVER, { kind: "net_worth", months: 2 }, "en");
    const last = (c: typeof without) =>
      c.shape?.type === "line" ? (c.shape.points.at(-1)?.value ?? 0) : 0;
    expect(last(withIt) - last(without)).toBe(70_000);
    // This account's past is worked back from its transactions: the chart says so.
    expect(withIt.estimated).toBe(true);

    portfolio.value = { ...portfolio.value, unpriced: true };
    const unpriced = await buildChatChart(SAVER, { kind: "net_worth", months: 2 }, "en");
    expect(unpriced.unconverted.length).toBeGreaterThan(0);
  });

  it("says a budget left spending out even when it isn't among those drawn", async () => {
    const { budgets, categories, transactions } = await import("@/db/schema");
    const made = await fixture.db
      .insert(categories)
      .values(
        Array.from({ length: 12 }, (_, i) => ({
          slug: `b${i}`,
          nameEs: `B${i}`,
          nameEn: `B${i}`,
          icon: "x",
          color: "#000",
        })),
      )
      .returning({ id: categories.id });
    await fixture.db.insert(users).values({ id: 98, encryptionSalt: "s98" });
    await fixture.db
      .insert(budgets)
      .values(made.map((c) => ({ userId: 98, categoryId: c.id, monthlyCents: 10_000 })));
    await fixture.db.insert(transactions).values(
      made.map((c, i) => ({
        userId: 98,
        accountId,
        externalId: `budget-${i}`,
        bookingDate: new Date(),
        amountCents: -5_000,
        // No stored rate: its known spending is zero, so it sorts last.
        currency: i === 0 ? "JPY" : "EUR",
        rawDescription: "x",
        categoryId: c.id,
        needsReview: false,
      })),
    );
    const chart = await buildChatChart(98, { kind: "budget_status" }, "en");
    const items = chart.shape?.type === "bullets" ? chart.shape.items : [];
    expect(items.length).toBeLessThan(12);
    expect(items.map((i) => i.label)).not.toContain("B0");
    expect(chart.unconverted).toEqual(["JPY"]);
  });

  it("draws goals and budgets in the home currency, and names what it can't convert", async () => {
    const { budgets, categories, goals, investFxRates, users } = await import("@/db/schema");
    const db = fixture.db;
    await db.insert(users).values({ id: 95, encryptionSalt: "s95" });
    const day = new Date().toISOString().slice(0, 10);
    await db.insert(investFxRates).values({ base: "EUR", quote: "CHF", day, rate: 0.8 });
    await db.insert(goals).values([
      { userId: 95, title: "Alps", targetCents: 8_000, savedCents: 800, currency: "CHF" },
      { userId: 95, title: "Tokyo", targetCents: 8_000, currency: "JPY" },
    ]);
    const made = await db
      .insert(categories)
      .values(
        ["d0", "d1"].map((slug) => ({
          slug,
          nameEs: slug,
          nameEn: slug,
          icon: "x",
          color: "#000",
        })),
      )
      .returning({ id: categories.id });
    await db.insert(budgets).values(
      made.map((c, i) => ({
        userId: 95,
        categoryId: c.id,
        monthlyCents: 8_000,
        currency: i === 0 ? "CHF" : "JPY",
      })),
    );
    const goal = await buildChatChart(95, { kind: "goal_progress" }, "en");
    expect(goal).toMatchObject({ currency: "EUR", unconverted: ["JPY"] });
    expect(goal.shape?.type === "bullets" && goal.shape.items).toEqual([
      { key: expect.any(String), label: "Alps", value: 1_000, target: 10_000 },
    ]);
    const budget = await buildChatChart(95, { kind: "budget_status" }, "en");
    expect(budget.unconverted).toEqual(["JPY"]);
    expect(budget.shape?.type === "bullets" && budget.shape.items).toMatchObject([
      { label: "d0", value: 0, target: 10_000 },
    ]);
  });

  it("draws no forecast of zeros when nothing is known", async () => {
    await fixture.db.insert(users).values({ id: 97, encryptionSalt: "s97" });
    expect((await buildChatChart(97, { kind: "forecast" }, "en")).shape).toBeNull();
  });

  it("keeps a portfolio-only net worth to the window asked for", async () => {
    // No bank accounts: the series would start at the portfolio's first day.
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    await fixture.db.insert(users).values({ id: 99, encryptionSalt: "s99" });
    portfolio.value = {
      currency: "EUR",
      valueCents: 50_000,
      history: [400, 300, 200, 100, 30, 0].map((ago) => ({ date: day(ago), cents: 50_000 })),
      historyKnown: true,
      historyFrom: day(400),
      unpriced: false,
    };
    const chart = await buildChatChart(99, { kind: "net_worth", months: 2 }, "en");
    const dates = chart.shape?.type === "line" ? chart.shape.points.map((p) => p.date) : [];
    expect(dates.length).toBeGreaterThan(0);
    expect(dates.every((d) => d >= day(62))).toBe(true);
  });
});
