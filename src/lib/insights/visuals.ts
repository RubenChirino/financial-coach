import "server-only";

import { and, count, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { investAlerts, transactions } from "@/db/schema";
import { getAccountSeries } from "@/lib/accounts/account-series";
import { type CumulativeSpend, getDailyCumulativeSpend } from "@/lib/accounts/spending";
import { budgetPace } from "@/lib/home/month";
import type { AlertFact } from "@/lib/investments/alerts";
import { seriesKeyFor } from "@/lib/recurring/detect";
import { listRecurringSubscriptions } from "@/lib/recurring/list";
import { outflowSeriesNames } from "@/lib/recurring/price-increase";
import type { InsightView } from "./engine";

type DriftLine = Extract<AlertFact, { code: "drift" }>;

/** The figures behind an insight's small chart. Amounts are in the home currency. */
export type InsightVisual =
  | {
      type: "budget";
      spentCents: number;
      budgetCents: number;
      /** Where spending would be by today at an even pace. */
      paceCents: number;
      /** Some of this month's spending has no exchange rate, so it is a minimum. */
      atLeast: boolean;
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

/** Daily and monthly sums convert at different rates: this much apart still agrees. */
const FX_SLACK = 0.01;

async function budgetVisual(userId: number, i: InsightView): Promise<InsightVisual> {
  const m = i.metrics;
  const opts = { categoryId: m.categoryId };
  const now = new Date();
  // The month the rule read: a month that has ended since is compared with nothing.
  const same =
    m.month === undefined || m.month === Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const [current, previous] = await Promise.all([
    getDailyCumulativeSpend(userId, 0, now, opts),
    getDailyCumulativeSpend(userId, -1, now, opts),
  ]);
  const budgetCents = m.budgetCents ?? 0;
  const complete = current.unconverted.length + previous.unconverted.length === 0;
  // The lines must tell the warning's story: in its currency, and ending at
  // what it says was spent (spending can move between the two reads).
  const spent = m.spentCents ?? 0;
  const last = current.cumulative[current.cumulative.length - 1] ?? 0;
  // A warning that left money out stays a minimum: a rate stored since would
  // make the line end above what it says.
  const agrees =
    m.atLeast !== 1 &&
    current.currency === i.currency &&
    previous.currency === i.currency &&
    Math.abs(last - spent) <= Math.max(100, spent * FX_SLACK);
  return {
    type: "budget",
    spentCents: m.spentCents ?? 0,
    budgetCents,
    paceCents: same
      ? budgetPace(budgetCents, current.cumulative.length, current.daysInMonth)
      : budgetCents,
    atLeast: m.atLeast === undefined ? current.unconverted.length > 0 : m.atLeast === 1,
    byDay: same && complete && agrees ? { current, previous } : null,
  };
}

/**
 * The last month of the account's balance, scaled to the home currency; null
 * without a rate, or when a payment in another currency makes it unknowable.
 */
async function balanceVisual(userId: number, i: InsightView): Promise<InsightVisual | null> {
  const m = i.metrics;
  const { rate } = m;
  if (rate === undefined) return null;
  const id = m.accountId ?? 0;
  const series = (await getAccountSeries(userId, { days: 31, accountIds: [id] })).get(id);
  if (!series || series.mixedCurrency) return null;
  // The rate converts from the currency the account had: a relink can change it.
  if (i.rateFrom !== undefined && series.currency.toUpperCase() !== i.rateFrom) return null;
  const known = series.points.filter((p) => p.date >= series.knownFrom);
  if (known.length < 2) return null;
  // At the rate the insight's text was written with.
  const values = known.map((p) => Math.round(p.balanceCents * rate));
  // The balance moved since the warning: its text stands, a chart would contradict it.
  if (m.balanceCents !== undefined && values[values.length - 1] !== m.balanceCents) return null;
  return { type: "balance", values, thresholdCents: m.thresholdCents ?? 0 };
}

/** What every price-rise chart needs, read once however many there are. */
type Recurring = () => Promise<
  [Awaited<ReturnType<typeof listRecurringSubscriptions>>, Map<string, Set<string>>]
>;

/**
 * The subscription's last charges, oldest first, in the currency the insight
 * compared them in; null when it is billed in another one by now.
 */
async function chargesVisual(
  userId: number,
  i: InsightView,
  recurring: Recurring,
): Promise<InsightVisual | null> {
  const m = i.metrics;
  const [subs, series] = await recurring();
  const sub = subs.find((s) => s.id === m.subscriptionId);
  const names = sub && series.get(seriesKeyFor(sub.merchantName, -1) ?? "");
  if (!sub?.currency || !names || sub.currency !== i.rateFrom) return null;
  // Ends at the charge the warning is about; a newer one would take its place.
  const latestId = m.latestId;
  const [latest] =
    latestId === undefined
      ? []
      : await db
          .select({ date: transactions.bookingDate })
          .from(transactions)
          .where(and(eq(transactions.userId, userId), eq(transactions.id, latestId)))
          .limit(1);
  if (latestId !== undefined && !latest) return null;
  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.bookingDate,
      cents: transactions.amountCents,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        lt(transactions.amountCents, 0),
        isNull(transactions.transferGroupId),
        inArray(transactions.merchantName, [...names]),
        eq(sql`upper(${transactions.currency})`, sub.currency),
        latest
          ? or(
              lt(transactions.bookingDate, latest.date),
              and(eq(transactions.bookingDate, latest.date), lte(transactions.id, latestId ?? 0)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(transactions.bookingDate), desc(transactions.id))
    .limit(CHARGES);
  // The last bar is the charge the warning is about, or there's no chart: it
  // may have become a transfer since, and an older charge would take its place.
  if (latestId !== undefined && rows[0]?.id !== latestId) return null;
  const charges = rows.reverse().map((r) => ({
    date: r.date.toISOString().slice(0, 10),
    // At the rate the insight's text was written with.
    cents: Math.round(Math.abs(r.cents) * (m.rate ?? 1)),
  }));
  const lastCents = charges[charges.length - 1]?.cents;
  if (m.latestCents !== undefined && lastCents !== m.latestCents) return null;
  return charges.length < 2
    ? null
    : { type: "charges", charges, averageCents: m.averageCents ?? 0 };
}

async function reviewVisual(userId: number, m: InsightView["metrics"]): Promise<InsightVisual> {
  // Both counts from the rule's own read, when it gave them.
  if (m.total !== undefined) return { type: "review", pending: m.count ?? 0, total: m.total };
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

function visualFor(
  userId: number,
  i: InsightView,
  recurring: Recurring,
): Promise<InsightVisual | null> | InsightVisual {
  const m = i.metrics;
  switch (i.kind) {
    case "overspend":
      return budgetVisual(userId, i);
    case "on_track":
      return {
        type: "saved",
        incomeCents: m.incomeCents ?? 0,
        spentCents: m.expenseCents ?? 0,
      };
    case "goal_near":
      return { type: "goal", ratio: (m.savedCents ?? 0) / (m.targetCents || 1) };
    case "low_balance":
      return balanceVisual(userId, i);
    case "recurring_increase":
      return chargesVisual(userId, i, recurring);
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
  let shared: ReturnType<Recurring> | null = null;
  const recurring: Recurring = () => {
    shared ??= Promise.all([listRecurringSubscriptions(userId), outflowSeriesNames(userId)]);
    return shared;
  };
  const all = await Promise.all(
    insights.map(async (i) => {
      try {
        return [i.key, await visualFor(userId, i, recurring)] as const;
      } catch (err) {
        // Not the message: a failed query's carries its values, merchant names too.
        console.warn(
          `[insights] ${i.kind} chart skipped:`,
          err instanceof Error ? err.name : "error",
        );
        return [i.key, null] as const;
      }
    }),
  );
  return new Map(all.flatMap(([key, v]) => (v ? [[key, v] as const] : [])));
}
