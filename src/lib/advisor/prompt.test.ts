import { describe, expect, it } from "vitest";
import { redact } from "@/lib/redact";
import { chartMarker } from "./chart-spec";
import type { AdvisorContext } from "./context";
import { buildSystemPrompt, chatHistory } from "./prompt";

const ctx: AdvisorContext = {
  generatedAt: "2026-04-20",
  currency: "EUR",
  dataThrough: "2026-04",
  accounts: {
    totalBalance: 1234,
    count: 2,
    byPurpose: { spending: 700, emergencyFund: 300, savings: 234 },
  },
  debts: {
    total: 4000,
    expensiveTotal: 1500,
    expensiveThresholdPct: 6,
    items: [
      { owed: 1500, ratePct: 21.9, minPayment: 50, expensive: true },
      { owed: 2500, ratePct: 2.5, minPayment: 120, expensive: false },
    ],
    plan: {
      monthlyPayment: 450,
      amountSource: "suggested",
      monthsToPayOff: 10,
      totalInterest: 160,
      belowMinimumPayments: false,
    },
    page: "/banks",
  },
  investmentSizing: {
    guard: "pay_debt_first",
    emergencyFundMonths: 3,
    emergencyFundTarget: 2400,
    availableToInvestNow: 0,
    monthlyContribution: 0,
    page: "/investments",
  },
  interest: {
    expectedThisMonth: 42,
    expectedNext12Months: 510,
    earnedSoFar: 12,
    byPurpose: [{ purpose: "savings", balance: 14000, averageRatePct: 3.66 }],
    page: "/banks",
  },
  months: [
    {
      month: "2026-04",
      income: 2500,
      expense: -800,
      net: 1700,
      txCount: 12,
      categories: [{ slug: "groceries", nameEn: "Groceries", spent: 200, txCount: 5 }],
    },
  ],
  topMerchants: [
    { name: redact("Mercadona"), totalSpent: 200, txCount: 5, categorySlug: "groceries" },
  ],
  budgets: [
    {
      slug: "groceries",
      nameEn: "Groceries",
      monthlyBudget: 300,
      spentThisMonth: 200,
      pctUsed: 67,
    },
  ],
  subscriptions: [
    {
      merchant: redact("Netflix"),
      amountPerCharge: 12,
      amountMonthly: 12,
      frequencyDays: 30,
      isActive: true,
    },
  ],
  goals: [],
  investorProfile: null,
  forecast: null,
  investments: null,
};

describe("buildSystemPrompt", () => {
  it("names the snapshot's home currency, euros only for EUR", () => {
    expect(buildSystemPrompt("en", ctx)).toContain("amounts in euros");
    const gbp = buildSystemPrompt("en", { ...ctx, currency: "GBP" });
    expect(gbp).toContain("amounts in GBP");
    expect(gbp).not.toContain("euro");
    expect(buildSystemPrompt("es", { ...ctx, currency: "GBP" })).toContain("importes en GBP");
  });

  it("includes the JSON snapshot inline so the model can use it", () => {
    const p = buildSystemPrompt("en", ctx);
    expect(p).toContain("USER_FINANCIAL_SNAPSHOT");
    expect(p).toContain('"totalBalance":1234');
    expect(p).toContain('"groceries"');
    expect(p).toContain("as of 2026-04-20");
  });

  it("carries the accounts by purpose, the debts and the sizing, with the rule to use them", () => {
    for (const lang of ["en", "es"] as const) {
      const p = buildSystemPrompt(lang, ctx);
      expect(p).toContain('"emergencyFund":300');
      expect(p).toContain('"expensiveTotal":1500');
      expect(p).toContain('"guard":"pay_debt_first"');
      expect(p).toContain("investmentSizing");
      expect(p).toContain("debts.expensiveTotal");
    }
  });

  it("carries the estimated interest, with the rule that it is an estimate", () => {
    for (const lang of ["en", "es"] as const) {
      const p = buildSystemPrompt(lang, ctx);
      expect(p).toContain('"expectedNext12Months":510');
      expect(p).toContain('"averageRatePct":3.66');
      const rules = p.split("USER_FINANCIAL_SNAPSHOT (JSON")[0]!;
      const rule = rules.split("\n").find((l) => l.includes('"interest"'));
      expect(rule).toContain('"accountsLeftOut"');
      expect(rule).toContain('"averageRatePct"');
      expect(rule).toContain("/banks");
    }
  });

  it("tells the coach to qualify every figure that can leave something out", () => {
    for (const lang of ["en", "es"] as const) {
      const rules = buildSystemPrompt(lang, ctx).split("USER_FINANCIAL_SNAPSHOT (JSON")[0]!;
      const rule = (marker: string) => rules.split("\n").find((l) => l.includes(`"${marker}"`));
      for (const block of ["months", "topMerchants", "budgets"]) {
        expect(rule("unconverted")).toContain(`"${block}"`);
      }
      expect(rule("monthsUnconverted")).toContain('"investmentSizing"');
      for (const estimate of ["spending", "income", "emergency_months"]) {
        expect(rule("incompleteEstimate")).toContain(`"${estimate}"`);
      }
    }
  });

  it("is the same for every turn of a day — nothing per-request in it", () => {
    expect(buildSystemPrompt("en", { ...ctx })).toBe(buildSystemPrompt("en", ctx));
    expect(buildSystemPrompt("en", ctx)).not.toMatch(/T\d{2}:\d{2}/);
  });

  it("uses the English system prompt when language is 'en'", () => {
    const p = buildSystemPrompt("en", ctx);
    expect(p).toMatch(/personal financial coach/);
    expect(p).toMatch(/same language as the user's most recent message/i);
  });

  it("uses the Spanish system prompt when language is 'es'", () => {
    const p = buildSystemPrompt("es", ctx);
    expect(p).toMatch(/coach financiero personal/);
    expect(p).toMatch(/mismo idioma que el último mensaje del usuario/i);
  });

  it("lets the coach discuss only the instruments in the investments snapshot", () => {
    const withInvest: AdvisorContext = {
      ...ctx,
      investments: {
        page: "/investments",
        tier: "moderate",
        currency: "EUR",
        investedValue: 12_000,
        unrealizedGainPct: 4.2,
        holdings: [
          {
            symbol: "WRLD.XETRA",
            name: "World fund",
            sleeve: "core_equity",
            weightPct: 80,
            gainPct: 5,
          },
        ],
        plan: [{ symbol: "WRLD.XETRA", name: "World fund", sleeve: "core_equity", weightPct: 60 }],
        openAlerts: [],
        foreignCurrencyPct: 70,
      },
    };
    for (const lang of ["en", "es"] as const) {
      const p = buildSystemPrompt(lang, withInvest);
      expect(p).toContain("USER_FINANCIAL_SNAPSHOT.investments");
      expect(p).toContain("/investments");
      expect(p).toContain('"symbol":"WRLD.XETRA"');
    }
  });

  it("forbids inventing numbers and recommending products in both languages", () => {
    const en = buildSystemPrompt("en", ctx);
    const es = buildSystemPrompt("es", ctx);
    expect(en).toMatch(/Do not invent numbers/);
    expect(en).toMatch(/NEVER recommend specific instruments/);
    expect(es).toMatch(/No inventes números/);
    expect(es).toMatch(/NUNCA recomiendes instrumentos concretos/);
  });
});

describe("chatHistory", () => {
  const m = (role: string, content: string) => ({ role, content });

  it("keeps user and assistant turns, the last N, starting on a user turn", () => {
    const msgs = [
      m("user", "q1"),
      m("assistant", "a1"),
      m("system", "note"),
      m("user", "q2"),
      m("assistant", "a2"),
      m("user", "q3"),
    ];
    // The last 4 turns open on "a1"; the window drops it to start at "q2".
    expect(chatHistory(msgs, 4)).toEqual([m("user", "q2"), m("assistant", "a2"), m("user", "q3")]);
    expect(chatHistory(msgs)).toHaveLength(5);
    expect(chatHistory([m("assistant", "hi")])).toEqual([]);
  });

  it("turns a reply's stored charts into a note of what was shown", () => {
    const reply = `Here.\n\n${chartMarker({ kind: "net_worth", months: 6 })}`;
    expect(chatHistory([m("user", "q"), m("assistant", reply)])[1]).toEqual(
      m("assistant", "Here.\n\n(chart shown: net_worth)"),
    );
  });
});
