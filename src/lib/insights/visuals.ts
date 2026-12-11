import "server-only";

import { and, count, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { investAlerts, transactions } from "@/db/schema";
import { getAccountSeries } from "@/lib/accounts/account-series";
import { converter, homeCurrencyOf } from "@/lib/accounts/balances";
import { type CumulativeSpend, getDailyCumulativeSpend } from "@/lib/accounts/spending";
import { budgetPace } from "@/lib/home/month";
import type { AlertFact } from "@/lib/investments/alerts";
import { seriesKeyFor } from "@/lib/recurring/detect";
import { listRecurringSubscriptions } from "@/lib/recurring/list";
import { type InsightView, outflowSeriesNames } from "./engine";

type DriftLine = Extract<AlertFact, { code: "drift" }>;

/** The figures behind an insight's small chart. Amounts are in the home currency. */
export type InsightVisual =
  | {
      type: "budget";
      spentCents: number;
      budgetCents: number;
      /** Where spending would be by today at an even pace. */
      paceCents: number;
      /**
       * Day by day against the month before; null while either month leaves
       * money out, which would make that line too low.
       */
      byDay: { current: CumulativeSpend; previous: CumulativeSpend } | null;
    }
  | { type: "saved"; incomeCents: number; spentCents: number }
  | { type: "goal"; ratio: number }
  | { type: "balance"; values: number[]; thresholdCents: number }
  | { type: "charges"; charges: { date: string; cents: number }[]; averageCents: number }
  | { type: "review"; pending: number; total: number }
  | { type: "drift"; lines: DriftLine[] };

const CHARGES = 6;

async function budgetVisual(userId: number, m: InsightView["metrics"]): Promise<InsightVisual> {
  const opts = { categoryId: m.categoryId };
  const now = new Date();
  const [current, previous] = await Promise.all([
    getDailyCumulativeSpend(userId, 0, now, opts),
    getDailyCumulativeSpend(userId, -1, now, opts),
  ]);
  const budgetCents = m.budgetCents ?? 0;
  const complete = current.unconverted.length + previous.unconverted.length === 0;
  return {
    type: "budget",
    spentCents: m.spentCents ?? 0,
    budgetCents,
    paceCents: budgetPace(budgetCents, current.cumulative.length, current.daysInMonth),
    byDay: complete ? { current, previous } : null,
  };
}

/** The last month of the account's balance, scaled to the home currency. */
async function balanceVisual(
  userId: number,
  m: InsightView["metrics"],
): Promise<InsightVisual | null> {
  const id = m.accountId ?? 0;
  const series = (await getAccountSeries(userId, { days: 31, accountIds: [id] })).get(id);
  if (!series) return null;
  const known = series.points.filter((p) => p.date >= series.knownFrom);
  if (known.length < 2) return null;
  const convert = await converter([series.currency], await homeCurrencyOf(userId));
  const values = known.map((p) => convert(p.balanceCents, series.currency));
  if (values.some((v) => v === null)) return null;
  return { type: "balance", values: values as number[], thresholdCents: m.thresholdCents ?? 0 };
}

/** The subscription's last charges, oldest first, in the currency it is billed in now. */
async function chargesVisual(
  userId: number,
  m: InsightView["metrics"],
): Promise<InsightVisual | null> {
  const [subs, series] = await Promise.all([
    listRecurringSubscriptions(userId),
    outflowSeriesNames(userId),
  ]);
  const sub = subs.find((s) => s.id === m.subscriptionId);
  const names = sub && series.get(seriesKeyFor(sub.merchantName, -1) ?? "");
  if (!sub?.currency || !names) return null;
  const rows = await db
    .select({ date: transactions.bookingDate, cents: transactions.amountCents })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        lt(transactions.amountCents, 0),
        isNull(transactions.transferGroupId),
        inArray(transactions.merchantName, [...names]),
        eq(sql`upper(${transactions.currency})`, sub.currency),
      ),
    )
    .orderBy(desc(transactions.bookingDate), desc(transactions.id))
    .limit(CHARGES);
  const convert = await converter([sub.currency], await homeCurrencyOf(userId));
  const charges = rows.reverse().flatMap((r) => {
    const cents = convert(Math.abs(r.cents), sub.currency as string);
    return cents === null ? [] : [{ date: r.date.toISOString().slice(0, 10), cents }];
  });
  return charges.length < 2
    ? null
    : { type: "charges", charges, averageCents: m.averageCents ?? 0 };
}

async function reviewVisual(userId: number, m: InsightView["metrics"]): Promise<InsightVisual> {
  const [row] = await db
    .select({ n: count() })
    .from(transactions)
    .where(eq(transactions.userId, userId));
  return { type: "review", pending: m.count ?? 0, total: row?.n ?? 0 };
}

/** A drift alert's target and current shares; other alerts have no chart. */
async function driftVisual(
  userId: number,
  m: InsightView["metrics"],
): Promise<InsightVisual | null> {
  const [row] = await db
    .select({ facts: investAlerts.triggersJson })
    .from(investAlerts)
    .where(and(eq(investAlerts.userId, userId), eq(investAlerts.id, m.alertId ?? 0)))
    .limit(1);
  let facts: AlertFact[] = [];
  try {
    facts = JSON.parse(row?.facts ?? "[]") as AlertFact[];
  } catch {
    return null;
  }
  if (!Array.isArray(facts)) return null;
  const lines = facts.filter((f): f is DriftLine => f?.code === "drift");
  return lines.length > 0 ? { type: "drift", lines } : null;
}

function visualFor(userId: number, i: InsightView): Promise<InsightVisual | null> | InsightVisual {
  const m = i.metrics;
  switch (i.kind) {
    case "overspend":
      return budgetVisual(userId, m);
    case "on_track":
      return {
        type: "saved",
        incomeCents: m.incomeCents ?? 0,
        spentCents: m.expenseCents ?? 0,
      };
    case "goal_near":
      return { type: "goal", ratio: (m.savedCents ?? 0) / (m.targetCents || 1) };
    case "low_balance":
      return balanceVisual(userId, m);
    case "recurring_increase":
      return chargesVisual(userId, m);
    case "needs_review":
      return reviewVisual(userId, m);
    case "invest_alert":
      return driftVisual(userId, m);
    case "invest_paused":
      return Promise.resolve(null);
  }
}

/**
 * The small chart of each insight, by insight key. One with nothing to draw
 * is absent, and its story shows only the text; so is one whose figures
 * can't be read, since a chart is no reason to lose the page. Read-only, like
 * the rules.
 */
export async function getInsightVisuals(
  userId: number,
  insights: readonly InsightView[],
): Promise<Map<string, InsightVisual>> {
  const all = await Promise.all(
    insights.map(async (i) => {
      try {
        return [i.key, await visualFor(userId, i)] as const;
      } catch (err) {
        console.warn(
          `[insights] ${i.kind} chart skipped:`,
          err instanceof Error ? err.message : String(err),
        );
        return [i.key, null] as const;
      }
    }),
  );
  return new Map(all.flatMap(([key, v]) => (v ? [[key, v] as const] : [])));
}
