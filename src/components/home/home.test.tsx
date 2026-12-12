import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PaceLines } from "@/components/charts/pace-lines";
import { SensitiveText } from "@/components/money/sensitive-text";
import type { DebtPlanView } from "@/lib/debts/data";
import type { AccountGroup } from "@/lib/home/account-groups";
import { NO_PORTFOLIO } from "@/lib/home/portfolio";
import type { NetWorthBreakdown } from "@/lib/networth/breakdown";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { AccountCards } from "./account-cards";
import { DebtCard } from "./debt-card";
import { MonthCard } from "./month-card";
import { NetWorthHero } from "./net-worth-hero";
import { SpendingCard } from "./spending-card";

const html = (node: ReactNode, locale: "en" | "es" = "en") =>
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
  );
/** Visible text only, with the narrow spaces Intl uses made plain. */
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const cumulative = (values: number[]) => ({
  month: "2026-12",
  currency: "EUR",
  daysInMonth: 31,
  cumulative: values,
  unconverted: [],
});

const month = (over: Partial<Parameters<typeof MonthCard>[0]>) => (
  <MonthCard
    title="This month"
    currency="EUR"
    intlLocale="en-GB"
    incomeCents={200_000}
    spentCents={80_000}
    savedCents={120_000}
    steps={[
      { key: "income", label: "Income", value: 200_000 },
      { key: "rest", label: "Everything else", value: -80_000 },
      { key: "saved", label: "Left over", value: 0, total: true },
    ]}
    pace={{ current: cumulative([30_000, 80_000]), previous: cumulative([50_000, 90_000]) }}
    complete={false}
    {...over}
  />
);

describe("MonthCard", () => {
  it("shows the month and how spending compares with the same day last month", () => {
    const out = text(html(month({})));
    expect(out).toContain("€1,200");
    expect(out).toContain("€100 less than by this day last month.");
    expect(text(html(month({ complete: true }), "es"))).toContain("menos que el mes anterior.");
  });

  it("claims nothing is left over while a currency has no rate", () => {
    const out = text(html(month({ savedCents: null, steps: [], note: "Leaves out GBP" })));
    expect(out).toContain("—");
    expect(out).toContain("Leaves out GBP");
    expect(out).not.toContain("Where it went");
  });
});

describe("NetWorthHero", () => {
  const breakdown: NetWorthBreakdown = {
    currency: "EUR",
    totalCents: 1_234_500,
    assetsCents: 1_234_500,
    debtsCents: 0,
    lines: [],
    unconverted: 0,
    possibleDuplicate: false,
  };

  it("keeps the figure and its notes when there is no line to draw", () => {
    const out = text(
      html(<NetWorthHero breakdown={breakdown} ranges={{}} notes={["Soon"]} intlLocale="en-GB" />),
    );
    expect(out).toContain("€12,345.00");
    expect(out).toContain("Soon");
    expect(out).not.toContain("Past");
  });
});

describe("SpendingCard", () => {
  it("lists the budgets closest to their limit first, and says which are over", () => {
    const out = text(
      html(
        <SpendingCard
          title="Spending"
          currency="EUR"
          intlLocale="en-GB"
          day={10}
          daysInMonth={30}
          categories={[
            { key: "a", name: "Rent", spentCents: 90_000, budgetCents: 100_000, unconverted: [] },
            { key: "b", name: "Fun", spentCents: 15_000, budgetCents: 10_000, unconverted: [] },
            { key: "c", name: "Gifts", spentCents: 5_000, budgetCents: null, unconverted: [] },
          ]}
        />,
      ),
    );
    const budgets = out.slice(out.indexOf("Your budgets"));
    expect(budgets.indexOf("Fun")).toBeLessThan(budgets.indexOf("Rent"));
    expect(budgets).toContain("€50 over budget");
    expect(budgets).not.toContain("Gifts");
    expect(out).not.toContain("exchange rate");
  });

  it("says when spending without an exchange rate is missing", () => {
    const card = (categories: Parameters<typeof SpendingCard>[0]["categories"]) =>
      text(
        html(
          <SpendingCard
            title="Spending"
            currency="EUR"
            intlLocale="en-GB"
            day={10}
            daysInMonth={30}
            categories={categories}
          />,
        ),
      );
    const partial = card([
      { key: "a", name: "Rent", spentCents: 1_000, budgetCents: 5_000, unconverted: ["GBP"] },
      { key: "b", name: "Fun", spentCents: 15_000, budgetCents: 10_000, unconverted: ["USD"] },
    ]);
    expect(partial).toContain("Spending in GBP, USD is left out");
    expect(partial).toContain("At least €50 over budget");
    expect(partial).toContain("so what's left is unknown".replaceAll("'", "&#x27;"));

    const none = card([
      { key: "a", name: "Rent", spentCents: 0, budgetCents: null, unconverted: ["GBP"] },
    ]);
    expect(none).toContain("No spending could be converted yet");
    expect(none).not.toContain("No categorized spending yet");
  });
});

describe("DebtCard", () => {
  const view = (over: Partial<DebtPlanView>): DebtPlanView => ({
    home: "EUR",
    debts: [],
    totalCents: 100_000,
    expensiveCents: 0,
    unconverted: 0,
    monthsOfData: 6,
    monthlySurplusCents: 50_000,
    suggestion: { cents: 10_000, minimumsCents: 20_000, source: "surplus" },
    chosenCents: null,
    plan: {
      monthlyCents: 10_000,
      months: 10,
      totalInterestCents: 0,
      belowMinimums: false,
      rateUnknown: false,
      debts: [],
      balancePoints: [],
      owedPoints: [],
    },
    ...over,
  });

  it("says what its figures leave out", () => {
    const plan = view({}).plan!;
    const complete = text(html(<DebtCard view={view({})} intlLocale="en-GB" />));
    const partial = text(
      html(
        <DebtCard
          view={view({ unconverted: 1, plan: { ...plan, belowMinimums: true, rateUnknown: true } })}
          intlLocale="en-GB"
        />,
      ),
    );
    for (const caveat of [
      "cover the minimum payments",
      "Some debts have no interest rate",
      "1 debt is in a currency without an exchange rate",
    ]) {
      expect(partial).toContain(caveat);
      expect(complete).not.toContain(caveat);
    }
  });

  it("doesn't call every debt cheap while one is left out", () => {
    const out = (over: Partial<DebtPlanView>) =>
      text(html(<DebtCard view={view(over)} intlLocale="en-GB" />));
    expect(out({})).toContain("Your debts cost less than");
    expect(out({ unconverted: 1 })).not.toContain("Your debts cost less than");
    expect(out({ unconverted: 1, expensiveCents: 5_000 })).toContain("You have expensive debt");
  });
});

describe("AccountCards", () => {
  it("marks a total that leaves an account out", () => {
    const group = (unconverted: number): AccountGroup => ({
      key: "savings",
      totalCents: 10_000,
      unconverted,
      rows: [],
      hasPortfolio: false,
    });
    const out = (g: AccountGroup) =>
      text(
        html(
          <AccountCards
            groups={[g]}
            portfolio={NO_PORTFOLIO}
            emergencyMonths={null}
            currency="EUR"
            intlLocale="en-GB"
          />,
        ),
      );
    expect(out(group(1))).toContain("Incomplete");
    expect(out(group(1))).toContain("1 account has no exchange rate yet");
    expect(out(group(0))).not.toContain("Incomplete");
  });
});

describe("PaceLines", () => {
  it("puts the same day at the same place for both months", () => {
    // Day 2 of 31 in both: x = 1/30 of 1000.
    const out = html(<PaceLines current={[1, 2]} previous={Array(30).fill(5)} days={31} />);
    expect(out.match(/L33\.33,/g)?.length).toBeGreaterThanOrEqual(2);
    expect(out).toContain("left:3.33");
  });
});

it("SensitiveText is blurred with the amounts", () => {
  expect(html(<SensitiveText>You saved €5</SensitiveText>)).toContain('class="sensitive"');
});
