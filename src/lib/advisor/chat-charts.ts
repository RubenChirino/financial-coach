import "server-only";

import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { goals } from "@/db/schema";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import { getCategoryHistory } from "@/lib/categories/history";
import { listCategoriesWithSpend } from "@/lib/categories/list";
import { getMonthSummaries, getTopCategoriesThisMonth } from "@/lib/dashboard/summary";
import { loadHomePortfolio } from "@/lib/home/data";
import { getUnifiedNetWorthSeries } from "@/lib/networth/unified";
import {
  getSpendingForecast,
  isCompleteForecast,
  type SpendingForecast,
} from "@/lib/predictions/forecast";
import { listSubscriptionsInHome } from "@/lib/recurring/list";
import { centsInHome, targetInHome } from "@/lib/transactions/totals";
import {
  type ChartShape,
  type ChartSpec,
  type ChatChartPayload,
  type ChatPart,
  splitChartMarkers,
} from "./chart-spec";

/** Bars and lists stay readable at this many entries. */
const MAX_ITEMS = 8;
const DEFAULT_MONTHS = 6;
/** About one point a week keeps a year's line light. */
const LINE_POINTS = 53;

type Language = "es" | "en";

/**
 * Every figure of a coach chart, from `userId`'s own rows: the model only
 * chose the kind. Amounts are in the home currency; what had no rate is
 * left out and listed, as everywhere else.
 */
export async function buildChatChart(
  userId: number,
  spec: ChartSpec,
  language: Language,
): Promise<ChatChartPayload> {
  const built = await shapeFor(userId, spec, language);
  return { spec, ...built };
}

/**
 * Stored messages as the chat draws them: each chart marker becomes the
 * chart, drawn again from today's data and said to be. A spec that appears
 * more than once is built once. A chart that can't be read is left out: it
 * is no reason to lose the conversation around it.
 */
export async function messagesWithCharts<M extends { role: string; content: string }>(
  userId: number,
  messages: readonly M[],
  language: Language,
): Promise<(M & { parts: ChatPart[] })[]> {
  const built = new Map<string, Promise<ChatChartPayload | null>>();
  const chartOf = (spec: ChartSpec) => {
    const key = JSON.stringify(spec);
    let chart = built.get(key);
    if (!chart) {
      chart = buildChatChart(userId, spec, language).then(
        (c) => ({ ...c, redrawn: true }),
        (err: unknown) => {
          // Not the message: a failed query's carries its values.
          console.warn(
            `[advisor] ${spec.kind} chart skipped:`,
            err instanceof Error ? err.name : "error",
          );
          return null;
        },
      );
      built.set(key, chart);
    }
    return chart;
  };
  return Promise.all(
    messages.map(async (m) => {
      if (m.role !== "assistant") {
        return { ...m, parts: [{ type: "text" as const, text: m.content }] };
      }
      const parts = await Promise.all(
        splitChartMarkers(m.content).map(async (p): Promise<ChatPart | null> => {
          if (p.type === "text") return p;
          const chart = await chartOf(p.spec);
          return chart && { type: "chart", chart };
        }),
      );
      return { ...m, parts: parts.filter((p) => p !== null) };
    }),
  );
}

async function shapeFor(
  userId: number,
  spec: ChartSpec,
  language: Language,
): Promise<Omit<ChatChartPayload, "spec">> {
  const months = spec.months ?? DEFAULT_MONTHS;
  const name = (c: { nameEs: string; nameEn: string }) => (language === "es" ? c.nameEs : c.nameEn);
  switch (spec.kind) {
    case "spending_trend": {
      // Finished months only, then this one so far.
      const rows = await getMonthSummaries(userId, 1 - months, 0);
      const currency = rows[0]?.currency ?? (await homeCurrencyOf(userId));
      const any = rows.some((r) => r.txCount > 0);
      return {
        currency,
        unconverted: unique(rows.flatMap((r) => r.unconverted)),
        shape: any
          ? {
              type: "bars",
              months: rows.map((r) => r.month),
              series: ["in", "out"],
              // Stored as an outflow (negative); drawn as an amount, like the forecast.
              values: rows.map((r) => [r.incomeCents, Math.abs(r.expenseCents)]),
            }
          : null,
      };
    }
    case "category_breakdown": {
      // One read of the home currency: the amounts are converted to it and
      // labelled with it, even if it changes meanwhile.
      const home = await homeCurrencyOf(userId);
      // Every category: one whose currency has no rate counts zero here and
      // would be cut by the limit, taking its "left out" note with it.
      const rows = await getTopCategoriesThisMonth(userId, ALL_CATEGORIES, 0, { home });
      const items = rows
        .filter((r) => r.spentCents > 0)
        .slice(0, MAX_ITEMS)
        .map((r) => ({ key: String(r.categoryId), label: name(r), value: r.spentCents }));
      return {
        currency: home,
        unconverted: unique(rows.flatMap((r) => r.unconverted)),
        shape: items.length > 0 ? { type: "list", items } : null,
      };
    }
    case "category_trend": {
      const home = await homeCurrencyOf(userId);
      const categories = await listCategoriesWithSpend(userId, new Date(), home);
      const wanted = fold(spec.category ?? "");
      const match = wanted
        ? categories.find((c) => fold(c.nameEs) === wanted || fold(c.nameEn) === wanted)
        : undefined;
      if (!match) return { currency: home, unconverted: [], shape: null };
      const history = await getCategoryHistory(userId, match.id, { months, home });
      const any = history.some((m) => m.spentCents > 0);
      return {
        currency: home,
        unconverted: unique(history.flatMap((m) => m.unconverted)),
        shape: any
          ? {
              type: "bars",
              months: history.map((m) => m.month),
              series: ["spent"],
              values: history.map((m) => [m.spentCents]),
            }
          : null,
      };
    }
    case "budget_status": {
      const home = await homeCurrencyOf(userId);
      const categories = await listCategoriesWithSpend(userId, new Date(), home);
      const all = categories.filter(
        (c) => c.budgetMonthlyCents !== null && c.budgetMonthlyCents > 0,
      );
      const budgeted = [...all]
        .sort(
          (a, b) =>
            b.spentThisMonthCents / (b.budgetMonthlyCents ?? 1) -
            a.spentThisMonthCents / (a.budgetMonthlyCents ?? 1),
        )
        .slice(0, MAX_ITEMS);
      return {
        currency: home,
        // Of every budget: one left out for its missing rate could belong here.
        unconverted: unique([
          ...all.flatMap((c) => c.unconverted),
          // And the budgets that can't be converted themselves.
          ...categories.flatMap((c) =>
            c.budgetSet && c.budgetMonthlyCents === null ? [c.budgetSet.currency] : [],
          ),
        ]),
        shape:
          budgeted.length > 0
            ? {
                type: "bullets",
                items: budgeted.map((c) => ({
                  key: String(c.id),
                  label: name(c),
                  value: c.spentThisMonthCents,
                  target: c.budgetMonthlyCents ?? 0,
                })),
              }
            : null,
      };
    }
    case "subscriptions": {
      const { home, rows } = await listSubscriptionsInHome(userId);
      const active = rows.filter((s) => s.isActive);
      const items = active
        .filter((s) => s.homeMonthlyCents !== null && s.homeMonthlyCents > 0)
        .sort((a, b) => (b.homeMonthlyCents ?? 0) - (a.homeMonthlyCents ?? 0))
        .slice(0, MAX_ITEMS)
        .map((s) => ({ key: String(s.id), label: s.merchantName, value: s.homeMonthlyCents ?? 0 }));
      return {
        currency: home,
        unconverted: unique(
          active.filter((s) => s.homeMonthlyCents === null).map((s) => s.currency ?? "?"),
        ),
        shape: items.length > 0 ? { type: "list", items } : null,
      };
    }
    case "forecast": {
      const forecast = await getSpendingForecast({ userId });
      // A subscription of unknown currency is left out too, with no currency to name.
      const unconverted = isCompleteForecast(forecast)
        ? []
        : unique([
            ...forecast.unconverted,
            ...(forecast.unknownCurrencySubscriptions > 0 ? [UNKNOWN_CURRENCY] : []),
          ]);
      return { currency: forecast.currency, unconverted, shape: forecastShape(forecast) };
    }
    case "goal_progress":
      return goalProgress(userId);
    case "net_worth": {
      // As Home draws it: investments in, from the first day there is data and
      // every holding had a price. Before `coveredFrom` some balances are
      // worked out backwards, which the chart says.
      const portfolio = await loadHomePortfolio(userId);
      const series = await getUnifiedNetWorthSeries(userId, {
        days: months * 31,
        portfolio: portfolio.history,
        // The portfolio's own currency: the two are added together.
        home: portfolio.currency ?? undefined,
      });
      const from = latestDay(series.reliableFrom, portfolio.historyFrom);
      const known = series.points.filter((p) => from === null || p.date >= from);
      const step = Math.max(1, Math.ceil(known.length / LINE_POINTS));
      const points = known
        .filter((_, i) => i % step === 0 || i === known.length - 1)
        .map((p) => ({ date: p.date, value: p.netCents }));
      // A day with a balance that had no rate is drawn without it.
      const partial =
        known.some((p) => !p.complete) || !portfolio.historyKnown || portfolio.unpriced;
      return {
        currency: series.currency,
        unconverted: partial ? [UNKNOWN_CURRENCY] : [],
        estimated:
          points.length >= 2 &&
          series.coveredFrom !== null &&
          (points[0]?.date ?? "") < series.coveredFrom,
        shape: points.length >= 2 ? { type: "line", points } : null,
      };
    }
  }
}

/** Every goal in the home currency, the newest first, so one scale fits them all. */
async function goalProgress(userId: number): Promise<Omit<ChatChartPayload, "spec">> {
  const [home, all] = await Promise.all([
    homeCurrencyOf(userId),
    db
      .select({
        id: goals.id,
        title: goals.title,
        savedCents: goals.savedCents,
        targetCents: goals.targetCents,
        currency: goals.currency,
      })
      .from(goals)
      .where(eq(goals.userId, userId))
      .orderBy(desc(goals.createdAt)),
  ]);
  const rows = all.filter((g) => g.targetCents > 0);
  const rates = await syncedHomeRates(
    rows.map((g) => g.currency),
    home,
  );
  const missing: string[] = [];
  const items = rows.flatMap((g) => {
    const value = centsInHome(g.savedCents, g.currency, rates, home);
    const target = targetInHome(g.targetCents, g.currency, rates, home);
    if (value === null || target === null) {
      missing.push(g.currency.toUpperCase());
      return [];
    }
    return [{ key: String(g.id), label: g.title, value, target }];
  });
  return {
    currency: home,
    unconverted: unique(missing),
    shape: items.length > 0 ? { type: "bullets", items: items.slice(0, MAX_ITEMS) } : null,
  };
}

/** Past months, then the ones ahead. Those are always there, as zeros when nothing is known. */
function forecastShape({ inputs, months }: SpendingForecast): ChartShape | null {
  const { history } = inputs;
  const known =
    history.length > 0 || inputs.recurringMonthlyOutCents > 0 || inputs.recurringMonthlyInCents > 0;
  if (!known || months.length === 0) return null;
  return {
    type: "bars",
    months: [...history, ...months].map((m) => m.month),
    series: ["in", "out"],
    values: [
      ...history.map((m) => [m.incomeCents, m.expenseCents]),
      ...months.map((m) => [m.projectedIncomeCents, m.projectedExpenseCents]),
    ],
    projectedFrom: history.length,
  };
}

const unique = (list: readonly string[]) => [...new Set(list)].sort();

/** More than there are categories. */
const ALL_CATEGORIES = 500;
/** Something left out with no currency to name: only "partial" is shown. */
const UNKNOWN_CURRENCY = "?";

const latestDay = (...days: (string | null)[]) =>
  days.reduce<string | null>((a, b) => (a === null || (b !== null && b > a) ? b : a), null);

/** Case and accents aside: "cafés" finds "Cafés" and "Cafes". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
