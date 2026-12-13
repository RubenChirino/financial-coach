import "server-only";

import { and, eq, isNotNull, max } from "drizzle-orm";
import { db } from "@/db/client";
import {
  type InvestListing,
  investAnalyses,
  investListings,
  investSecurities,
  investSettings,
  investTransactions,
} from "@/db/schema";
import { homeCurrencyOf } from "@/lib/accounts/balances";
import { writeBackup } from "@/lib/backup/snapshot";
import { env } from "@/lib/env";
import { runAnalysis, startAnalysisRow } from "../analysis/run";
import { refreshUniverse } from "../analysis/universe-refresh";
import { addDays, isSessionOpen, localDay, zonedToUtc } from "../exchanges";
import { companyFeed, type NewsFeed, pruneNews, refreshNews } from "../news";
import { budgeted } from "../providers/budget";
import { ProviderError } from "../providers/http";
import type { MarketDataProvider } from "../providers/market-data";
import { hasFeed, refreshForUser, refreshQuotes } from "../refresh";
import { runReview, severeReviewPending } from "../review/run";
import { ensureUniverse } from "../universe";
import { type JobOutcome, type JobRow, MAX_BACKOFF_MS, requestRun } from "./lock";

/**
 * The scheduler's jobs. Each is due by its own rule, runs under a lease
 * (see `lock.ts`) and reports when it should run next; a failure backs off.
 *
 *   prices         delayed quotes for held listings while their exchange is
 *                  open, and once after the close
 *   history        daily bars, splits, dividends and FX for what is held,
 *                  then the recommendable universe in rotation
 *   news           company headlines for the curated stocks, when anyone
 *                  holds a stock (the same fixed list for everyone)
 *   review:<id>    the user's review (rules always; the model when allowed)
 *   analysis:<id>  a new analysis every night, after the US markets close
 *   backup         a weekly snapshot of the local database
 *
 * After a price or history refresh, a severe signal that hasn't been
 * reviewed makes the user's review due at once. Price and history runs spend
 * provider calls within the day's budget (`providers/budget.ts`): once it is
 * spent they skip until the next run instead of draining the quota.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The quote is fetched once more within this long after the close. */
const AFTER_CLOSE_MS = 30 * MINUTE;
const HISTORY_EVERY_MS = 6 * HOUR;
const NEWS_EVERY_MS = 2 * HOUR;
const BACKUP_EVERY_MS = 7 * 24 * HOUR;
/** Spread runs by ±10% so restarts and many users don't line up. */
const JITTER = 0.1;

export interface JobContext {
  now: number;
  provider: MarketDataProvider | null;
  /** Users whose review was asked for by a severe signal in this process. */
  requested: Set<number>;
}

export interface JobDef {
  key: string;
  userId: number | null;
  intervalMs: number;
  /** Whether the job should run now, given its row (null before its first run). */
  due(row: JobRow | null, now: number): boolean;
  run(ctx: JobContext): Promise<JobOutcome>;
}

export function jittered(intervalMs: number, random: () => number = Math.random): number {
  return Math.round(intervalMs * (1 + (random() * 2 - 1) * JITTER));
}

/**
 * Due when its next run time has come; a job that never ran is due at once.
 * A next run further away than the interval or the longest backoff (a
 * shorter interval set since) counts as due too.
 */
export function dueByRow(row: JobRow | null, now: number, intervalMs: number): boolean {
  const next = row?.nextRunAt?.getTime() ?? null;
  if (next === null) return true;
  return next <= now || next - now > Math.max(intervalMs, MAX_BACKOFF_MS) * 1.5;
}

function ok(intervalMs: number, now: number): JobOutcome {
  return { status: "ok", nextRunAt: now + jittered(intervalMs) };
}

const isBudgetCode = (code: string) => code === "rate_limited";
const isBudgetSpent = (err: unknown) => err instanceof ProviderError && isBudgetCode(err.code);

function budgetSpent(intervalMs: number, now: number): JobOutcome {
  return { status: "skipped", nextRunAt: now + jittered(intervalMs), reason: "budget" };
}

// ---------------------------------------------------------------------------
// What the jobs read
// ---------------------------------------------------------------------------

/** Users with anything to monitor: a transaction, or the disclaimer acknowledged. */
export async function investUsers(): Promise<number[]> {
  const [traders, acked] = await Promise.all([
    db.selectDistinct({ userId: investTransactions.userId }).from(investTransactions),
    db
      .select({ userId: investSettings.userId })
      .from(investSettings)
      .where(isNotNull(investSettings.disclaimerAckAt)),
  ]);
  return [...new Set([...traders, ...acked].map((r) => r.userId))].sort((a, b) => a - b);
}

/** Listings anyone has traded, with the users who traded them. */
async function tradedListings(): Promise<{ listing: InvestListing; userIds: Set<number> }[]> {
  const rows = await db
    .selectDistinct({ listing: investListings, userId: investTransactions.userId })
    .from(investTransactions)
    .innerJoin(investListings, eq(investTransactions.listingId, investListings.id));
  const byId = new Map<number, { listing: InvestListing; userIds: Set<number> }>();
  for (const r of rows) {
    const entry = byId.get(r.listing.id) ?? { listing: r.listing, userIds: new Set<number>() };
    entry.userIds.add(r.userId);
    byId.set(r.listing.id, entry);
  }
  return [...byId.values()];
}

/** Open, or closed less than half an hour ago (the post-close quote). */
export function quoteWanted(exchange: string, now: number): boolean {
  return isSessionOpen(exchange, now) || isSessionOpen(exchange, now - AFTER_CLOSE_MS);
}

/** Company feeds for every curated stock: one fixed list, whoever holds what. */
async function curatedCompanyFeeds(): Promise<NewsFeed[]> {
  const rows = await db
    .select({ securityId: investSecurities.id, newsQuery: investListings.newsQuery })
    .from(investSecurities)
    .innerJoin(investListings, eq(investListings.securityId, investSecurities.id))
    .where(
      and(
        eq(investSecurities.vehicle, "stock"),
        eq(investSecurities.metadataSource, "seed"),
        isNotNull(investListings.newsQuery),
      ),
    );
  const seen = new Set<number>();
  const feeds: NewsFeed[] = [];
  for (const r of rows) {
    if (seen.has(r.securityId) || !r.newsQuery) continue;
    seen.add(r.securityId);
    feeds.push(companyFeed({ securityId: r.securityId, newsQuery: r.newsQuery }));
  }
  return feeds;
}

async function anyoneHoldsAStock(): Promise<boolean> {
  const [row] = await db
    .select({ id: investTransactions.id })
    .from(investTransactions)
    .innerJoin(investListings, eq(investTransactions.listingId, investListings.id))
    .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id))
    .where(eq(investSecurities.vehicle, "stock"))
    .limit(1);
  return row !== undefined;
}

async function lastAnalysisAt(userId: number): Promise<number | null> {
  const [row] = await db
    .select({ at: max(investAnalyses.startedAt) })
    .from(investAnalyses)
    .where(and(eq(investAnalyses.userId, userId), eq(investAnalyses.kind, "full")));
  return row?.at ? row.at.getTime() : null;
}

/**
 * After a refresh: make the reviews with an unreviewed severe signal due now.
 * One user's failure doesn't cost the others their check; it fails the job
 * once all are done, so it is retried.
 */
async function escalate(userIds: Iterable<number>, ctx: JobContext): Promise<void> {
  const errors: unknown[] = [];
  for (const userId of userIds) {
    if (ctx.requested.has(userId)) continue;
    try {
      if (!(await severeReviewPending(userId, ctx.now))) continue;
      await requestRun(`review:${userId}`, ctx.now, userId);
      ctx.requested.add(userId);
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
}

// ---------------------------------------------------------------------------
// The jobs
// ---------------------------------------------------------------------------

function pricesJob(): JobDef {
  const intervalMs = env().INVEST_PRICE_REFRESH_MIN * MINUTE;
  return {
    key: "prices",
    userId: null,
    intervalMs,
    due: (row, now) => dueByRow(row, now, intervalMs),
    async run(ctx) {
      if (!ctx.provider) return { status: "skipped", nextRunAt: ctx.now + HOUR, reason: "manual" };
      const traded = (await tradedListings()).filter(
        (t) => hasFeed(t.listing) && quoteWanted(t.listing.exchange, ctx.now),
      );
      if (traded.length === 0) return ok(intervalMs, ctx.now);
      const { provider, budget } = await budgeted(ctx.provider, ctx.now);
      // A small plan can't afford quotes; holdings are valued at the last close.
      if (budget?.smallPlan) {
        return { status: "skipped", nextRunAt: ctx.now + HOUR, reason: "small_plan" };
      }
      let stored = false;
      try {
        await refreshQuotes(
          traded.map((t) => t.listing),
          provider,
          ctx.now,
          () => {
            stored = true;
          },
        );
      } catch (err) {
        if (isBudgetSpent(err)) return budgetSpent(intervalMs, ctx.now);
        throw err;
      } finally {
        // Quotes stored before a failure can raise a severe signal as well.
        if (stored) await escalate(new Set(traded.flatMap((t) => [...t.userIds])), ctx);
      }
      return ok(intervalMs, ctx.now);
    },
  };
}

function historyJob(users: readonly number[]): JobDef {
  return {
    key: "history",
    userId: null,
    intervalMs: HISTORY_EVERY_MS,
    due: (row, now) => dueByRow(row, now, HISTORY_EVERY_MS),
    async run(ctx) {
      const changed: number[] = [];
      const provider = ctx.provider ? (await budgeted(ctx.provider, ctx.now)).provider : null;
      for (const userId of users) {
        // FX is synced without a provider too; bars and actions need one.
        // A spent budget comes back as an issue in the result, not a throw.
        const result = await refreshForUser(userId, { provider, now: ctx.now });
        if (result.changed) changed.push(userId);
      }
      await escalate(changed, ctx);
      if (provider) {
        // What's left of the day's budget keeps the analysis' universe current, stalest first.
        // Home currency only orders a security's listings; the first user's stands for all.
        const home = users[0] === undefined ? "EUR" : await homeCurrencyOf(users[0]);
        const universe = await refreshUniverse(provider, { now: ctx.now, home });
        // Everyone, not only who got something new: it also retries holdings whose own refresh
        // failed, and a check that an earlier run missed is made up here. It reads only the database.
        await escalate(users, ctx);
        if (!universe.complete && universe.issues.some((i) => isBudgetCode(i.code))) {
          return budgetSpent(HISTORY_EVERY_MS, ctx.now);
        }
      }
      return ok(HISTORY_EVERY_MS, ctx.now);
    },
  };
}

function newsJob(): JobDef {
  return {
    key: "news",
    userId: null,
    intervalMs: NEWS_EVERY_MS,
    due: (row, now) => dueByRow(row, now, NEWS_EVERY_MS),
    async run(ctx) {
      if (!(await anyoneHoldsAStock())) {
        // Nothing to fetch, but old headlines still expire.
        await pruneNews(ctx.now);
        return {
          status: "skipped",
          nextRunAt: ctx.now + jittered(NEWS_EVERY_MS),
          reason: "no_stocks",
        };
      }
      await ensureUniverse();
      await refreshNews(await curatedCompanyFeeds(), { now: ctx.now });
      return ok(NEWS_EVERY_MS, ctx.now);
    },
  };
}

function reviewJob(userId: number): JobDef {
  const intervalMs = env().INVEST_REVIEW_HOURS * HOUR;
  return {
    key: `review:${userId}`,
    userId,
    intervalMs,
    due: (row, now) => dueByRow(row, now, intervalMs),
    async run(ctx) {
      const severe = ctx.requested.delete(userId);
      await runReview({ userId, trigger: severe ? "severe_trigger" : "schedule", now: ctx.now });
      return ok(intervalMs, ctx.now);
    },
  };
}

/**
 * When the nightly analysis runs. Wall Street closes at 22:00 in Madrid (21:00
 * in the weeks the two change their clocks apart), and its last prices take a
 * while to reach the data provider.
 */
const ANALYSIS_TIME = "23:30";
const ANALYSIS_ZONE = "Europe/Madrid";

/**
 * The instant the next automatic analysis is due: the night that closes the
 * interval since the last one. One started after that day's close in New York
 * already saw its prices, so it counts as that night's.
 */
export function nextAnalysisAt(lastAt: number, intervalHours: number): number {
  const day = localDay(lastAt, ANALYSIS_ZONE);
  const sawClose = lastAt >= zonedToUtc(day, "16:00", "America/New_York");
  const nights = Math.max(1, Math.round(intervalHours / 24)) - (sawClose ? 0 : 1);
  return zonedToUtc(addDays(day, nights), ANALYSIS_TIME, ANALYSIS_ZONE);
}

function analysisJob(userId: number, lastAt: number | null): JobDef {
  const hours = env().INVEST_ANALYSIS_HOURS;
  const intervalMs = hours * HOUR;
  return {
    key: `analysis:${userId}`,
    userId,
    intervalMs,
    // Counted from the last analysis, whoever started it; the first one is the user's to start.
    // A night missed because the machine was off is made up when it is back, once.
    due: (row, now) => {
      if (lastAt === null || now < nextAnalysisAt(lastAt, hours)) return false;
      const next = row?.nextRunAt?.getTime() ?? null;
      return next === null || next <= now;
    },
    async run(ctx) {
      const started = await startAnalysisRow(userId, "schedule", ctx.now);
      if (!started.reused) {
        await runAnalysis({ userId, analysisId: started.analysisId, useLlm: true, now: ctx.now });
      }
      return { status: "ok", nextRunAt: null };
    },
  };
}

function backupJob(): JobDef {
  return {
    key: "backup",
    userId: null,
    intervalMs: BACKUP_EVERY_MS,
    due: (row, now) => dueByRow(row, now, BACKUP_EVERY_MS),
    async run(ctx) {
      const result = await writeBackup(new Date(ctx.now));
      if (result.skipped === "remote_database") {
        return {
          status: "skipped",
          nextRunAt: ctx.now + BACKUP_EVERY_MS,
          reason: "remote_database",
        };
      }
      return { status: "ok", nextRunAt: ctx.now + BACKUP_EVERY_MS };
    },
  };
}

/** Every job, in the order a tick considers them. */
export async function plannedJobs(provider: MarketDataProvider | null): Promise<JobDef[]> {
  const users = await investUsers();
  const jobs: JobDef[] = [];
  if (provider) jobs.push(pricesJob());
  if (users.length > 0) jobs.push(historyJob(users), newsJob());
  for (const userId of users) jobs.push(reviewJob(userId));
  for (const userId of users) {
    const settings = await db
      .select({ autoAnalysis: investSettings.autoAnalysis })
      .from(investSettings)
      .where(eq(investSettings.userId, userId));
    if (settings[0]?.autoAnalysis === false) continue;
    jobs.push(analysisJob(userId, await lastAnalysisAt(userId)));
  }
  jobs.push(backupJob());
  return jobs;
}
