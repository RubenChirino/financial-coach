import "server-only";

import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { goals } from "@/db/schema";
import { homeCurrencyOf } from "@/lib/accounts/balances";
import { getCategoryHistory } from "@/lib/categories/history";
import { listCategoriesWithSpend } from "@/lib/categories/list";
import { getMonthSummaries, getTopCategoriesThisMonth } from "@/lib/dashboard/summary";
import { getUnifiedNetWorthSeries } from "@/lib/networth/unified";
import { getSpendingForecast } from "@/lib/predictions/forecast";
import { listSubscriptionsInHome } from "@/lib/recurring/list";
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
 * more than once is built once.
 */
export async function messagesWithCharts<M extends { role: string; content: string }>(
  userId: number,
  messages: readonly M[],
  language: Language,
): Promise<(M & { parts: ChatPart[] })[]> {
  const built = new Map<string, Promise<ChatChartPayload>>();
  const chartOf = (spec: ChartSpec) => {
    const key = JSON.stringify(spec);
    let chart = built.get(key);
    if (!chart) {
      chart = buildChatChart(userId, spec, language).then((c) => ({ ...c, redrawn: true }));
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
        splitChartMarkers(m.content).map(
          async (p): Promise<ChatPart> =>
            p.type === "text" ? p : { type: "chart", chart: await chartOf(p.spec) },
        ),
      );
      return { ...m, parts };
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
      const [home, rows] = await Promise.all([
        homeCurrencyOf(userId),
        getTopCategoriesThisMonth(userId, MAX_ITEMS),
      ]);
      const items = rows
        .filter((r) => r.spentCents > 0)
        .map((r) => ({ key: String(r.categoryId), label: name(r), value: r.spentCents }));
      return {
        currency: home,
        unconverted: unique(rows.flatMap((r) => r.unconverted)),
        shape: items.length > 0 ? { type: "list", items } : null,
      };
    }
    case "category_trend": {
      const [home, categories] = await Promise.all([
        homeCurrencyOf(userId),
        listCategoriesWithSpend(userId),
      ]);
      const wanted = fold(spec.category ?? "");
      const match = wanted
        ? categories.find((c) => fold(c.nameEs) === wanted || fold(c.nameEn) === wanted)
        : undefined;
      if (!match) return { currency: home, unconverted: [], shape: null };
      const history = await getCategoryHistory(userId, match.id, { months });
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
      const [home, categories] = await Promise.all([
        homeCurrencyOf(userId),
        listCategoriesWithSpend(userId),
      ]);
      const budgeted = categories
        .filter((c) => c.budgetMonthlyCents !== null && c.budgetMonthlyCents > 0)
        .sort(
          (a, b) =>
            b.spentThisMonthCents / (b.budgetMonthlyCents ?? 1) -
            a.spentThisMonthCents / (a.budgetMonthlyCents ?? 1),
        )
        .slice(0, MAX_ITEMS);
      return {
        currency: home,
        unconverted: unique(budgeted.flatMap((c) => c.unconverted)),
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
      const history = forecast.inputs.history;
      const shape: ChartShape | null =
        forecast.months.length > 0
          ? {
              type: "bars",
              months: [...history.map((m) => m.month), ...forecast.months.map((m) => m.month)],
              series: ["in", "out"],
              values: [
                ...history.map((m) => [m.incomeCents, m.expenseCents]),
                ...forecast.months.map((m) => [m.projectedIncomeCents, m.projectedExpenseCents]),
              ],
              projectedFrom: history.length,
            }
          : null;
      return { currency: forecast.currency, unconverted: forecast.unconverted, shape };
    }
    case "goal_progress": {
      const [home, rows] = await Promise.all([
        homeCurrencyOf(userId),
        db
          .select({
            id: goals.id,
            title: goals.title,
            savedCents: goals.savedCents,
            targetCents: goals.targetCents,
          })
          .from(goals)
          .where(eq(goals.userId, userId))
          .orderBy(desc(goals.createdAt))
          .limit(MAX_ITEMS),
      ]);
      const items = rows
        .filter((g) => g.targetCents > 0)
        .map((g) => ({
          key: String(g.id),
          label: g.title,
          value: g.savedCents,
          target: g.targetCents,
        }));
      return {
        currency: home,
        unconverted: [],
        shape: items.length > 0 ? { type: "bullets", items } : null,
      };
    }
    case "net_worth": {
      const series = await getUnifiedNetWorthSeries(userId, { days: months * 31 });
      const known = series.points.filter(
        (p) => series.knownFrom === null || p.date >= series.knownFrom,
      );
      const step = Math.max(1, Math.ceil(known.length / LINE_POINTS));
      const points = known
        .filter((_, i) => i % step === 0 || i === known.length - 1)
        .map((p) => ({ date: p.date, value: p.netCents }));
      // A day with a balance that had no rate is drawn without it.
      const partial = known.some((p) => !p.complete);
      return {
        currency: series.currency,
        unconverted: partial ? ["?"] : [],
        shape: points.length >= 2 ? { type: "line", points } : null,
      };
    }
  }
}

const unique = (list: readonly string[]) => [...new Set(list)].sort();

/** Case and accents aside: "cafés" finds "Cafés" and "Cafes". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
