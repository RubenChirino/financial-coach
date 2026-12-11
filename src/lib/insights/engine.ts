import "server-only";

import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { db } from "@/db/client";
import {
  accounts,
  goals,
  insightDismissals,
  investAlerts,
  investJobs,
  investSecurities,
  requisitions,
  transactions,
} from "@/db/schema";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import { savedThisMonth } from "@/lib/dashboard/saving";
import {
  getMonthSummary,
  getNeedsReviewCount,
  getTopCategoriesThisMonth,
} from "@/lib/dashboard/summary";
import { investEnabled } from "@/lib/investments/config";
import { seriesKeyFor } from "@/lib/recurring/detect";
import { listRecurringSubscriptions } from "@/lib/recurring/list";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

/**
 * Insight rules.
 *
 * Insights are computed on read and never stored: `computeInsights` is
 * read-only, so rendering the dashboard writes nothing. Each rule gives every
 * insight a key that names what it is about:
 *
 *   needs_review                              transactions waiting for review
 *   overspend:<categoryId>:<YYYY-MM>          a budget exceeded this month
 *   on_track:<YYYY-MM>                        saving this month
 *   low_balance:<accountId>                   a linked account under 100 of the home currency
 *   goal_near:<goalId>                        a goal 80–99 % funded
 *   recurring_increase:<subscriptionId>:<cents>  a subscription's price rose
 *   invest_alert:<alertId>                    an open Investments alert (warning or worse)
 *   invest_paused                             Investments monitoring keeps failing
 *
 * Dismissing stores the key (`insight_dismissals`) and hides it for 30 days.
 * A key that changes — a new month, a new price — is a new insight and shows
 * again. Dashboard, notifications bell and email digest all read
 * `listActiveInsights` = computed − dismissed.
 *
 * Every amount a rule compares or shows is in the user's home currency,
 * converted at the latest stored rate. A figure that can't be converted (no
 * rate stored for one of its currencies) is left out, not added in mixed units.
 *
 * No LLM calls. Text lives in `messages/*.json` under `insights`.
 */

export type InsightKind =
  | "overspend"
  | "needs_review"
  | "recurring_increase"
  | "low_balance"
  | "on_track"
  | "goal_near"
  | "invest_alert"
  | "invest_paused";
export type InsightSeverity = "info" | "warning" | "positive";

export interface InsightView {
  key: string;
  kind: InsightKind;
  severity: InsightSeverity;
  title: string;
  body: string;
  actionLabel: string;
  actionHref: string;
  /**
   * The raw numbers behind the text, for the story mini charts: counts, ids
   * and amounts in minor units. Amounts are exactly those the rule compared
   * and shows in `body`. Keys depend on `kind`.
   */
  metrics: Record<string, number>;
  /**
   * The currency of the amounts in `metrics`: the home currency. Null when
   * the rule converts no amount (counts and ids only, or a goal, whose
   * amounts carry no currency).
   */
  currency: string | null;
}

/** How long a dismissal hides its key. */
export const DISMISS_FOR_MS = 30 * 24 * 60 * 60 * 1000;
/** A key is at most this long (keys are built from ids and numbers). */
export const MAX_INSIGHT_KEY_LENGTH = 120;

interface Hit {
  key: string;
  kind: InsightKind;
  severity: InsightSeverity;
  href: string;
  values?: Record<string, string | number>;
  metrics?: Record<string, number>;
  currency?: string;
}

interface RuleContext {
  userId: number;
  locale: "es" | "en";
  /** `YYYY-MM` of `now` in UTC, the month the summary queries use. */
  month: string;
  /** The user's home currency, which every amount is shown in. */
  home: string;
}

const intlLocale = (locale: RuleContext["locale"]) => (locale === "es" ? "es-ES" : "en-GB");

/** Cents of the home currency, formatted for the user's language. */
function money(cents: number, ctx: RuleContext, fractionDigits = 0): string {
  return (cents / 100).toLocaleString(intlLocale(ctx.locale), {
    style: "currency",
    currency: ctx.home,
    maximumFractionDigits: fractionDigits,
  });
}

export function monthKey(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

// ─── Rules ────────────────────────────────────────────────────────────────────

async function ruleNeedsReview(ctx: RuleContext): Promise<Hit[]> {
  const count = await getNeedsReviewCount(ctx.userId);
  if (count === 0) return [];
  return [
    {
      key: "needs_review",
      kind: "needs_review",
      severity: "warning",
      href: "/transactions?review=1",
      values: { count },
      metrics: { count },
    },
  ];
}

/**
 * Spending and budget are both in the home currency. A currency without a
 * rate is left out of the spending, so a category flagged here is over budget
 * even without it, and the percentage says "at least".
 */
async function ruleOverspend(ctx: RuleContext): Promise<Hit[]> {
  const cats = await getTopCategoriesThisMonth(ctx.userId, 12, 0);
  return cats
    .filter((c) => c.budgetMonthlyCents && c.spentCents > c.budgetMonthlyCents)
    .map((c) => {
      const budget = c.budgetMonthlyCents as number;
      return {
        key: `overspend:${c.categoryId}:${ctx.month}`,
        kind: "overspend",
        severity: "warning",
        href: "/categories",
        values: {
          name: ctx.locale === "es" ? c.nameEs : c.nameEn,
          pct: Math.round(((c.spentCents - budget) / budget) * 100),
          atLeast: c.unconverted.length > 0 ? "yes" : "no",
        },
        metrics: { categoryId: c.categoryId, spentCents: c.spentCents, budgetCents: budget },
        currency: ctx.home,
      };
    });
}

/**
 * Saving this month, in the home currency. Silent while a currency can't be
 * converted: leaving out its spending could turn a loss into a saving.
 */
async function ruleOnTrack(ctx: RuleContext): Promise<Hit[]> {
  const month = await getMonthSummary(ctx.userId, 0);
  const saved = savedThisMonth(month);
  if (saved === null || saved <= 0) return [];
  return [
    {
      key: `on_track:${ctx.month}`,
      kind: "on_track",
      severity: "positive",
      href: "/goals",
      // The currency the figures were read in, should the setting change meanwhile.
      values: { saved: money(saved, { ...ctx, home: month.currency }) },
      metrics: {
        savedCents: saved,
        incomeCents: month.incomeCents,
        expenseCents: Math.abs(month.expenseCents),
      },
      currency: month.currency,
    },
  ];
}

/** 100 units of the home currency (€100 for a euro user). */
const LOW_BALANCE_CENTS = 10_000;

/**
 * Linked accounts under the threshold, each balance converted to the home
 * currency first. An account in a currency without a rate is skipped.
 */
/**
 * Units of `home` per unit of `currency`; undefined without a stored rate. A
 * rule hands it on as `metrics.rate`, so its chart (`getInsightVisuals`)
 * converts at the rate the text used, not at one synced in between.
 */
function rateInto(home: string, currency: string, rates: Readonly<Record<string, number>>) {
  const ccy = currency.toUpperCase();
  return ccy === home ? 1 : rates[ccy];
}

async function ruleLowBalance(ctx: RuleContext): Promise<Hit[]> {
  const rows = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      balanceCents: accounts.balanceCents,
      currency: accounts.currency,
    })
    .from(accounts)
    .innerJoin(requisitions, eq(accounts.requisitionId, requisitions.id))
    .where(
      and(
        eq(accounts.userId, ctx.userId),
        eq(requisitions.status, "linked"),
        gte(accounts.balanceCents, 0),
      ),
    );
  const currencies = rows.map((r) => r.currency);
  const rates = await syncedHomeRates(currencies, ctx.home);
  const hits: Hit[] = [];
  for (const a of rows) {
    const rate = rateInto(ctx.home, a.currency, rates);
    // Zero is zero at any rate; another balance can't be compared without one.
    if (rate === undefined && a.balanceCents !== 0) continue;
    const balance = Math.round(a.balanceCents * (rate ?? 0));
    if (balance >= LOW_BALANCE_CENTS) continue;
    hits.push({
      key: `low_balance:${a.id}`,
      kind: "low_balance",
      severity: "warning",
      href: "/banks",
      values: { name: a.name, balance: money(balance, ctx) },
      metrics: {
        accountId: a.id,
        balanceCents: balance,
        thresholdCents: LOW_BALANCE_CENTS,
        // Absent without one, and then its chart is left out.
        ...(rate === undefined ? {} : { rate }),
      },
      currency: ctx.home,
    });
  }
  return hits;
}

async function ruleGoalNear(ctx: RuleContext): Promise<Hit[]> {
  const near = await db
    .select()
    .from(goals)
    .where(
      and(
        eq(goals.userId, ctx.userId),
        sql`CAST(${goals.savedCents} AS REAL) / CAST(${goals.targetCents} AS REAL) >= 0.8`,
        sql`CAST(${goals.savedCents} AS REAL) / CAST(${goals.targetCents} AS REAL) < 1.0`,
      ),
    )
    .limit(2);
  return near.map((g) => ({
    key: `goal_near:${g.id}`,
    kind: "goal_near",
    severity: "positive",
    href: "/goals",
    values: {
      emoji: g.emoji,
      title: g.title,
      pct: Math.round((g.savedCents / g.targetCents) * 100),
    },
    metrics: { goalId: g.id, savedCents: g.savedCents, targetCents: g.targetCents },
  }));
}

/**
 * The merchant names (spellings) of each outflow series, keyed by
 * `seriesKeyFor` as detection groups them ("Cloudbox" and "CLOUDBOX" are one
 * series). One row per merchant name from SQL.
 */
export async function outflowSeriesNames(userId: number): Promise<Map<string, Set<string>>> {
  const rows = await db
    .selectDistinct({ merchant: sql<string>`${transactions.merchantName}` })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        lt(transactions.amountCents, 0),
        isNotNull(transactions.merchantName),
      ),
    );
  const series = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = seriesKeyFor(r.merchant, -1);
    if (!key) continue;
    const names = series.get(key) ?? new Set<string>();
    names.add(r.merchant);
    series.set(key, names);
  }
  return series;
}

interface LatestCharge {
  merchant: string;
  amountCents: number;
  /** Upper-cased, read with the amount so the two always match. */
  currency: string;
  bookingDate: number;
  id: number;
}

/** The latest outflow per merchant name: one window query for all of them. */
async function latestChargeByName(
  userId: number,
  merchants: readonly string[],
): Promise<Map<string, LatestCharge>> {
  if (merchants.length === 0) return new Map();
  const rows = await db.all<LatestCharge>(sql`
    select "merchant_name" as "merchant", "amount_cents" as "amountCents",
      "currency", "booking_date" as "bookingDate", "id"
    from (
      select "transactions"."merchant_name", "transactions"."amount_cents",
        upper("transactions"."currency") as "currency",
        "transactions"."booking_date", "transactions"."id",
        row_number() over (
          partition by "transactions"."merchant_name"
          order by "transactions"."booking_date" desc, "transactions"."id" desc
        ) as "rn"
      from "transactions"
      where "transactions"."user_id" = ${userId}
        and "transactions"."amount_cents" < 0
        and "transactions"."transfer_group_id" is null
        and "transactions"."merchant_name" in (${sql.join(
          merchants.map((m) => sql`${m}`),
          sql`, `,
        )})
    ) where "rn" = 1`);
  return new Map(rows.map((r) => [r.merchant, r]));
}

/** The most recent of a series' charges across its spellings. */
function latestOf(names: Iterable<string>, byName: Map<string, LatestCharge>) {
  let latest: LatestCharge | undefined;
  for (const name of names) {
    const r = byName.get(name);
    if (!r) continue;
    const order = latest
      ? Number(r.bookingDate) - Number(latest.bookingDate) || r.id - latest.id
      : 1;
    if (order > 0) latest = r;
  }
  return latest;
}

/**
 * Subscriptions whose latest charge jumped above their average — the silent
 * price hike. Needs a ≥ 15 % rise and at least 1 unit of the home currency
 * (€1), to ignore rounding noise.
 *
 * A subscription's average is in the currency detection stored with it, so
 * the latest charge is compared with it in that currency (the ratio needs no
 * rate), then both are converted to the home currency to test the minimum
 * rise and to be shown. Skipped: a row from before the currency column (until
 * detection runs again), a latest charge in another currency (the series is
 * switching currency, or the charge came in after detection last ran), and a
 * currency with no stored rate.
 */
async function ruleRecurringIncrease(ctx: RuleContext): Promise<Hit[]> {
  const subs = (await listRecurringSubscriptions(ctx.userId)).filter(
    (s): s is typeof s & { currency: string } =>
      s.isActive && !!s.merchantName && s.averageAmountCents > 0 && s.currency !== null,
  );
  if (subs.length === 0) return [];

  // The latest charge of each subscription's series, across its spellings.
  const seriesNames = await outflowSeriesNames(ctx.userId);
  const namesOf = new Map<number, Set<string>>();
  for (const sub of subs) {
    // The stored name is a spelling of the series, so it gives the same key.
    const key = seriesKeyFor(sub.merchantName, -1);
    const names = key ? seriesNames.get(key) : undefined;
    if (names) namesOf.set(sub.id, names);
  }
  const byName = await latestChargeByName(ctx.userId, [
    ...new Set([...namesOf.values()].flatMap((names) => [...names])),
  ]);
  const latestBy = new Map<number, { cents: number; currency: string }>();
  for (const sub of subs) {
    const names = namesOf.get(sub.id);
    const latest = names ? latestOf(names, byName) : undefined;
    // The average's unit must be the charge's: never compare across currencies.
    if (latest && latest.currency === sub.currency) {
      latestBy.set(sub.id, { cents: Math.abs(Number(latest.amountCents)), currency: sub.currency });
    }
  }

  const currencies = [...latestBy.values()].map((l) => l.currency);
  const rates = await syncedHomeRates(currencies, ctx.home);

  const hits: Hit[] = [];
  for (const s of subs) {
    const latest = latestBy.get(s.id);
    if (!latest) continue;
    const avg = s.averageAmountCents;
    // Both in the series' own currency, so the ratio needs no rate.
    if (latest.cents < avg * 1.15) continue;
    const rate = rateInto(ctx.home, latest.currency, rates);
    if (rate === undefined) continue;
    const latestHome = Math.round(latest.cents * rate);
    const avgHome = Math.round(avg * rate);
    if (latestHome - avgHome < 100) continue;
    hits.push({
      // The charge in its own currency: a key that doesn't move with the rate.
      key: `recurring_increase:${s.id}:${latest.cents}`,
      kind: "recurring_increase",
      severity: "warning",
      href: "/subscriptions",
      values: {
        merchant: s.merchantName,
        latest: money(latestHome, ctx, 2),
        average: money(avgHome, ctx, 2),
        pct: Math.round(((latest.cents - avg) / avg) * 100),
      },
      metrics: { subscriptionId: s.id, latestCents: latestHome, averageCents: avgHome, rate },
      currency: ctx.home,
    });
  }
  return hits;
}

/** The invest tables are missing: the database predates migration 0034. */
function isMissingTable(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (/no such table/i.test(e.message)) return true;
  }
  return false;
}

/** Investments rules stay silent when the feature is off or not migrated yet. */
function investRule(rule: (ctx: RuleContext) => Promise<Hit[]>) {
  return async (ctx: RuleContext): Promise<Hit[]> => {
    if (!investEnabled()) return [];
    try {
      return await rule(ctx);
    } catch (err) {
      if (isMissingTable(err)) return [];
      throw err;
    }
  };
}

/** How many open alerts the bell lists one by one. */
const MAX_INVEST_ALERTS = 5;

/**
 * Open Investments alerts worth a notification: warnings and critical ones
 * (an exit signal, a large drift from the plan, a suspected split). The
 * alert itself stays open on /investments when its bell entry is dismissed.
 */
async function ruleInvestAlerts(ctx: RuleContext): Promise<Hit[]> {
  const rows = await db
    .select({
      id: investAlerts.id,
      kind: investAlerts.kind,
      action: investAlerts.action,
      severity: investAlerts.severity,
      name: investSecurities.name,
    })
    .from(investAlerts)
    .leftJoin(investSecurities, eq(investAlerts.securityId, investSecurities.id))
    .where(
      and(
        eq(investAlerts.userId, ctx.userId),
        eq(investAlerts.status, "open"),
        inArray(investAlerts.severity, ["warning", "critical"]),
      ),
    )
    .orderBy(desc(investAlerts.updatedAt))
    .limit(MAX_INVEST_ALERTS);
  return rows.map((a) => ({
    key: `invest_alert:${a.id}`,
    kind: "invest_alert",
    severity: "warning",
    href: "/investments?tab=alerts",
    values: { name: a.name ?? "", kind: a.kind, action: a.action },
    metrics: { alertId: a.id },
  }));
}

/** Failures in a row after which monitoring counts as paused (it keeps retrying). */
const PAUSED_AFTER_FAILURES = 3;

/** The shared price and history jobs, or the user's own review, keep failing. */
async function ruleInvestPaused(ctx: RuleContext): Promise<Hit[]> {
  const [row] = await db
    .select({ key: investJobs.key })
    .from(investJobs)
    .where(
      and(
        gte(investJobs.failures, PAUSED_AFTER_FAILURES),
        or(
          and(isNull(investJobs.userId), inArray(investJobs.key, ["prices", "history"])),
          and(eq(investJobs.userId, ctx.userId), eq(investJobs.key, `review:${ctx.userId}`)),
        ),
      ),
    )
    .limit(1);
  if (!row) return [];
  return [
    { key: "invest_paused", kind: "invest_paused", severity: "warning", href: "/investments" },
  ];
}

const RULES = [
  ruleNeedsReview,
  ruleOverspend,
  ruleOnTrack,
  ruleLowBalance,
  ruleGoalNear,
  ruleRecurringIncrease,
  investRule(ruleInvestAlerts),
  investRule(ruleInvestPaused),
];

const SEVERITY_ORDER: Record<InsightSeverity, number> = { warning: 0, positive: 1, info: 2 };

function render(hits: Hit[], locale: RuleContext["locale"]): InsightView[] {
  const t = createTranslator({
    locale,
    messages: locale === "es" ? es : en,
    namespace: "insights",
  });
  // Keys are built from the kind, which `messages/*.json` covers for both locales.
  const text = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  return hits.map((h) => ({
    key: h.key,
    kind: h.kind,
    severity: h.severity,
    title: text(`${h.kind}.title`, h.values),
    body: text(`${h.kind}.body`, h.values),
    actionLabel: text(`${h.kind}.action`),
    actionHref: h.href,
    metrics: h.metrics ?? {},
    currency: h.currency ?? null,
  }));
}

/** Every insight that applies to the user now. Read-only. */
export async function computeInsights(
  userId: number,
  locale: string,
  now: Date = new Date(),
): Promise<InsightView[]> {
  const ctx: RuleContext = {
    userId,
    locale: locale === "en" ? "en" : "es",
    month: monthKey(now),
    home: await homeCurrencyOf(userId),
  };
  const hits = (await Promise.all(RULES.map((rule) => rule(ctx)))).flat();
  return render(hits, ctx.locale);
}

/** Computed insights minus those dismissed in the last 30 days; warnings first. */
export async function listActiveInsights(
  userId: number,
  locale: string,
  now: Date = new Date(),
): Promise<InsightView[]> {
  const [computed, dismissed] = await Promise.all([
    computeInsights(userId, locale, now),
    db
      .select({ key: insightDismissals.insightKey })
      .from(insightDismissals)
      .where(
        and(
          eq(insightDismissals.userId, userId),
          gte(insightDismissals.dismissedAt, new Date(now.getTime() - DISMISS_FOR_MS)),
        ),
      ),
  ]);
  const hidden = new Set(dismissed.map((d) => d.key));
  return computed
    .filter((i) => !hidden.has(i.key))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/**
 * Dismiss insights by key. Only keys the user's rules produce right now are
 * stored — anything else is ignored. One batch: upsert the dismissals and
 * prune the user's expired ones. Returns the keys dismissed.
 */
export async function dismissInsights(
  userId: number,
  keys: readonly string[],
  locale: string,
  now: Date = new Date(),
): Promise<string[]> {
  const current = new Set((await computeInsights(userId, locale, now)).map((i) => i.key));
  const valid = [...new Set(keys)].filter((k) => current.has(k));
  const [first, ...rest] = valid;
  if (first === undefined) return [];
  const upsert = (key: string) =>
    db
      .insert(insightDismissals)
      .values({ userId, insightKey: key, dismissedAt: now })
      .onConflictDoUpdate({
        target: [insightDismissals.userId, insightDismissals.insightKey],
        set: { dismissedAt: now },
      });
  await db.batch([
    upsert(first),
    ...rest.map(upsert),
    db
      .delete(insightDismissals)
      .where(
        and(
          eq(insightDismissals.userId, userId),
          lt(insightDismissals.dismissedAt, new Date(now.getTime() - DISMISS_FOR_MS)),
        ),
      ),
  ]);
  return valid;
}
