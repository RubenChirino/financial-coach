import { heroRanges } from "@/app/dev/kit/kit-charts";
import { AccountCards } from "@/components/home/account-cards";
import { MonthCard } from "@/components/home/month-card";
import { NetWorthHero } from "@/components/home/net-worth-hero";
import { SpendingCard } from "@/components/home/spending-card";
import type { AccountGroup, AccountRow } from "@/lib/home/account-groups";
import type { HomePortfolio } from "@/lib/home/portfolio";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { type Text, useLang } from "./text";

/*
 * Invented people and money for the live components. Nothing here comes from
 * a real account.
 */

/** The formatting every live component needs, in the page's language. */
export function useMoney() {
  const intlLocale = intlLocaleFor(useLang());
  return { currency: "EUR", intlLocale } as const;
}

/** A steady climb with small, repeatable wobbles. */
export function wobble(points: number, from: number, to: number, size = 0.03): number[] {
  return Array.from({ length: points }, (_, i) => {
    const t = i / Math.max(1, points - 1);
    const wave = Math.sin(i * 1.7) * 0.5 + Math.sin(i * 0.6 + 1) * 0.5;
    const calm = i === points - 1 ? 0 : wave;
    return Math.round((from + (to - from) * t) * (1 + calm * size));
  });
}

/** Running totals from daily amounts. */
export function running(daily: readonly number[]): number[] {
  let sum = 0;
  return daily.map((v) => {
    sum += v;
    return sum;
  });
}

const DAYS = [
  95_000, 1_240, 0, 6_820, 2_150, 0, 4_300, 1_899, 0, 7_460, 2_010, 0, 12_800, 0, 3_350, 5_120, 0,
  2_480, 8_900, 1_150,
];
const LAST = [
  95_000, 3_100, 2_200, 5_400, 0, 9_800, 4_100, 0, 6_700, 3_900, 0, 8_300, 2_100, 5_600, 0, 7_900,
  3_300, 4_800, 0, 6_200, 2_700, 9_100, 0, 3_600, 5_200, 0, 4_400, 7_300, 2_900, 3_800,
];
export const PACE = { current: running(DAYS), previous: running(LAST), days: 31 };

const cumulative = (month: string, values: number[], daysInMonth: number) => ({
  month,
  currency: "EUR",
  daysInMonth,
  cumulative: values,
  unconverted: [],
});

export const CATEGORY = {
  rent: { en: "Rent", es: "Alquiler" },
  groceries: { en: "Groceries", es: "Supermercado" },
  eatingOut: { en: "Eating out", es: "Restaurantes" },
  transport: { en: "Transport", es: "Transporte" },
  subscriptions: { en: "Subscriptions", es: "Suscripciones" },
  health: { en: "Health", es: "Salud" },
  gifts: { en: "Gifts", es: "Regalos" },
} satisfies Record<string, Text>;

/** The kit's ranges without the "money put in" line, which only the portfolio has. */
const NET_WORTH = Object.fromEntries(
  Object.entries(heroRanges(3_486_250)).map(([range, s]) => [range, { points: s.points }]),
);

export function SampleHero() {
  const money = useMoney();
  return (
    <NetWorthHero
      breakdown={{
        currency: "EUR",
        totalCents: 3_486_250,
        assetsCents: 3_986_250,
        debtsCents: -500_000,
        lines: [],
        unconverted: 0,
        possibleDuplicate: false,
      }}
      ranges={NET_WORTH}
      notes={[]}
      intlLocale={money.intlLocale}
    />
  );
}

export function SampleMonth() {
  const { intlLocale } = useMoney();
  const lang = useLang();
  const spent = PACE.current[PACE.current.length - 1] ?? 0;
  const income = 285_000;
  const label = (en: string, es: string) => (lang === "en" ? en : es);
  return (
    <MonthCard
      title={label("This month", "Este mes")}
      currency="EUR"
      intlLocale={intlLocale}
      incomeCents={income}
      spentCents={spent}
      savedCents={income - spent}
      steps={[
        { key: "income", label: label("Income", "Ingresos"), value: income },
        { key: "rent", label: CATEGORY.rent[lang], value: -95_000 },
        { key: "food", label: CATEGORY.groceries[lang], value: -24_300 },
        { key: "rest", label: label("The rest", "El resto"), value: -(spent - 119_300) },
        { key: "saved", label: label("Left over", "Queda"), value: 0, total: true },
      ]}
      pace={{
        current: cumulative("2026-12", PACE.current, 31),
        previous: cumulative("2026-11", PACE.previous, 30),
      }}
      complete={false}
    />
  );
}

export function SampleSpending() {
  const { intlLocale } = useMoney();
  const lang = useLang();
  const row = (key: keyof typeof CATEGORY, spentCents: number, budgetCents: number | null) => ({
    key,
    name: CATEGORY[key][lang],
    spentCents,
    budgetCents,
    unconverted: [],
  });
  return (
    <SpendingCard
      title={lang === "en" ? "Spending" : "Gastos"}
      currency="EUR"
      intlLocale={intlLocale}
      day={20}
      daysInMonth={31}
      categories={[
        row("rent", 95_000, null),
        row("groceries", 24_300, 40_000),
        row("eatingOut", 19_860, 18_000),
        row("transport", 9_480, 15_000),
        row("subscriptions", 5_240, 6_000),
        row("health", 3_100, null),
      ]}
    />
  );
}

const account = (
  id: number,
  name: Text | string,
  bank: string,
  cents: number,
  from: number,
): Omit<AccountRow, "name"> & { name: Text | string } => ({
  id,
  name,
  institutionName: bank,
  institutionLogoUrl: null,
  ibanLast4: String(1_000 + id * 1_117).slice(-4),
  isManual: false,
  isImported: false,
  balanceCents: cents,
  currency: "EUR",
  homeCents: cents,
  trend: { values: wobble(30, from, cents), changePct: (cents - from) / from },
});

export function SampleAccounts() {
  const { intlLocale } = useMoney();
  const lang = useLang();
  const rows = (...list: ReturnType<typeof account>[]): AccountRow[] =>
    list.map((a) => ({ ...a, name: typeof a.name === "string" ? a.name : a.name[lang] }));
  const group = (key: AccountGroup["key"], list: AccountRow[], portfolio = 0): AccountGroup => ({
    key,
    totalCents: list.reduce((s, a) => s + a.balanceCents, portfolio),
    unconverted: 0,
    rows: list,
    hasPortfolio: portfolio > 0,
  });
  const portfolio: HomePortfolio = {
    currency: "EUR",
    valueCents: 1_204_430,
    history: [],
    historyKnown: true,
    historyFrom: null,
    unpriced: false,
    month: { values: wobble(30, 1_160_000, 1_204_430, 0.02), returnPct: 0.031 },
  };
  return (
    <AccountCards
      groups={[
        group(
          "spending",
          rows(account(3, { en: "Everyday", es: "Diaria" }, "Banco Azul", 284_120, 312_000)),
        ),
        group(
          "emergency",
          rows(account(5, { en: "Cushion", es: "Colchón" }, "Caja Norte", 780_000, 745_000)),
        ),
        group("investments", [], 1_204_430),
      ]}
      portfolio={portfolio}
      emergencyMonths={4.2}
      currency="EUR"
      intlLocale={intlLocale}
    />
  );
}
