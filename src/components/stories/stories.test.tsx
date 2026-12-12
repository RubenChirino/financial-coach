import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InsightVisual as Visual } from "@/lib/insights/visuals";
import type { MonthlyRecap } from "@/lib/recap/data";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { HomeStories, listedInsight } from "./home-stories";
import { InsightVisual } from "./insight-visual";
import { recapSlides } from "./recap-slides";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/insights/actions", () => ({ dismissInsightAction: async () => ({ ok: true }) }));

const text = (node: ReactNode, locale: "en" | "es" = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? en : es}
      timeZone="UTC"
      onError={(e) => {
        throw e;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

const spend = (month: string, cumulative: number[]) => ({
  month,
  currency: "EUR",
  daysInMonth: 30,
  cumulative,
  unconverted: [],
});

const recap: MonthlyRecap = {
  month: "2026-11",
  incomeCents: 200_000,
  spentCents: 150_000,
  savedCents: 50_000,
  unconverted: [],
  categories: [{ key: "home", name: "Housing", spentCents: 90_000 }],
  top: [
    { key: "home", name: "Housing", spentCents: 90_000, beforeCents: 60_000 },
    { key: "gym", name: "Fitness", spentCents: 10_000, beforeCents: 0 },
  ],
  pace: {
    current: spend("2026-11", [50_000, 150_000]),
    previous: spend("2026-10", [50_000, 120_000]),
  },
  netWorth: { startCents: 1_000_000, endCents: 1_050_000, values: [1_000_000, 1_050_000] },
  biggestDay: { day: 2, cents: 100_000, daily: [50_000, 100_000] },
  subscriptions: {
    count: 2,
    monthlyCents: 2_500,
    yearlyCents: 31_200,
    top: [{ key: "1", name: "Streamflix", cents: 1_599 }],
  },
};
const props = { currency: "EUR", intlLocale: "en-GB" };

describe("recapSlides", () => {
  it("tells the month in six slides", () => {
    const slides = recapSlides({ recap, ...props });
    expect(slides.map((s) => s.key)).toEqual([
      "saved",
      "top",
      "pace",
      "netWorth",
      "day",
      "subscriptions",
    ]);
    const out = text(slides.map((s) => <div key={s.key}>{s.content}</div>));
    expect(out).toContain("You had €500 left over");
    expect(out).toContain("Housing took the most");
    expect(out).toContain("up 50%");
    expect(out).toContain("New");
    expect(out).toContain("€300 more than the month before");
    expect(out).toContain("€10,500");
    expect(out).toContain("Monday 2 November: €1,000");
    expect(out).toContain("2 subscriptions cost you €25 a month");
    // By cadence, not twelve times the monthly figure.
    expect(out).toContain("about €312 a year");
    // The line charts' figures, for whoever can't see them.
    expect(out).toContain("Day November October 1 €500 €500 2 €1,500 €1,200");
    expect(out).toContain("From €10,000.00 to €10,500.00");
  });

  it("leaves out what can't be worked out, and renders in Spanish", () => {
    const slides = recapSlides({
      recap: {
        ...recap,
        savedCents: null,
        netWorth: null,
        biggestDay: null,
        subscriptions: null,
        pace: { ...recap.pace, previous: spend("2026-10", [0, 0]) },
      },
      currency: "EUR",
      intlLocale: "es-ES",
    });
    expect(slides.map((s) => s.key)).toEqual(["top"]);
    expect(text(slides[0]?.content, "es")).toContain("Lo que más se llevó: Housing");
  });
});

describe("the recap's pace slide", () => {
  it("compares whole months, the last days of a longer one included", () => {
    // Both had spent €100 by the 30th; October spent €50 more on the 31st.
    const flat = Array<number>(30).fill(10_000);
    const slides = recapSlides({
      recap: {
        ...recap,
        pace: {
          current: spend("2026-11", flat),
          previous: spend("2026-10", [...flat, 15_000]),
        },
      },
      ...props,
    });
    const out = text(slides.find((s) => s.key === "pace")?.content);
    expect(out).toContain("€50 less than the month before");
  });
});

describe("InsightVisual", () => {
  const pace = spend("2026-12", [1_000, 3_000]);
  const visuals: Visual[] = [
    {
      type: "budget",
      spentCents: 30_000,
      budgetCents: 20_000,
      paceCents: 8_000,
      atLeast: false,
      byDay: { current: pace, previous: pace },
    },
    { type: "saved", incomeCents: 100_000, spentCents: 60_000 },
    { type: "goal", ratio: 0.85 },
    { type: "balance", values: [20_000, 6_400], thresholdCents: 10_000 },
    {
      type: "charges",
      charges: [
        { date: "2026-10-05", cents: 1_299 },
        { date: "2026-11-05", cents: 1_599 },
      ],
      averageCents: 1_366,
    },
    { type: "review", pending: 3, total: 300 },
    {
      type: "drift",
      lines: [{ code: "drift", group: "equity", currentBps: 7_000, targetBps: 6_000, off: true }],
    },
  ];

  it.each(["en", "es"] as const)("draws every kind in %s", (locale) => {
    const out = text(
      visuals.map((v) => <InsightVisual key={v.type} visual={v} {...props} />),
      locale,
    );
    expect(out).toContain("€300");
    expect(out).toContain("€400"); // what's left of income after spending
    expect(out).toContain("85%");
    expect(out).toContain("€15.99");
    expect(out).toContain("99%");
    expect(out).toContain("70%");
    expect(out).toContain(locale === "en" ? "From €200.00 to €64.00" : "De €200.00 a €64.00");
  });
});

it("draws no day-by-day comparison when a month leaves money out", () => {
  const budget = {
    type: "budget",
    spentCents: 30_000,
    budgetCents: 20_000,
    paceCents: 8_000,
    atLeast: false,
    byDay: null,
  } as const;
  const out = text(<InsightVisual visual={budget} {...props} />);
  expect(out).toContain("€300");
  expect(out).not.toContain("Day by day");
});

describe("HomeStories", () => {
  const home = (over: Partial<Parameters<typeof HomeStories>[0]>) => (
    <HomeStories insights={[]} visuals={new Map()} recap={recap} {...props} {...over} />
  );

  it("puts the recap before the insights", () => {
    const out = text(
      home({
        insights: [
          {
            key: "needs_review",
            kind: "needs_review",
            severity: "warning",
            title: "3 transactions need review",
            body: "Some are uncategorised.",
            actionLabel: "Review now",
            actionHref: "/transactions?review=1",
            metrics: { count: 3 },
            currency: null,
          },
        ],
      }),
    );
    expect(out).toMatch(/For you.*See all.*November recap.*3 transactions need review/);
  });

  it("hands the client list an insight's text, never its raw metrics", () => {
    const listed = listedInsight({
      key: "overspend-4",
      kind: "overspend",
      severity: "warning",
      title: "Groceries is over budget",
      body: "You spent €420 of €350.",
      actionLabel: "See budget",
      actionHref: "/categories",
      metrics: { spentCents: 42_000, budgetCents: 35_000, categoryId: 4 },
      currency: "EUR",
      rateFrom: "USD",
    });
    expect(listed).not.toHaveProperty("metrics");
    expect(listed).not.toHaveProperty("rateFrom");
    expect(listed).toMatchObject({ title: "Groceries is over budget", currency: "EUR" });
  });

  it("shows nothing without a recap or insights", () => {
    expect(text(home({ recap: null })).trim()).toBe("");
  });
});
