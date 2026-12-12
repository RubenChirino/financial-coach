import "server-only";

import { and, eq, gte, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db/client";
import { recurringSubscriptions, transactions } from "@/db/schema";
import { normalizeMerchant } from "@/lib/merchant";
import { mean, median, stdDev } from "@/lib/stats";

/**
 * Recurring-subscription detector.
 *
 * Walks the last `lookbackDays` of transactions, groups them by a normalized
 * merchant key (separately for inflows and outflows so the same name can hold
 * both), and for each group with enough samples decides whether the cadence +
 * amount stability look like a recurring charge or recurring deposit.
 *
 * Heuristics (intentionally conservative to keep false positives low):
 *   - At least 3 occurrences in the lookback window.
 *   - Inter-transaction gap median sits within ±15% of a known cadence
 *     (weekly, biweekly, monthly, quarterly, yearly).
 *   - Amount coefficient-of-variation ≤ 0.15 for outflows, ≤ 0.05 for
 *     inflows (payroll deposits are exceptionally stable; we don't want to
 *     accidentally mark "received cash from a friend" as a salary).
 *
 * Sign convention in the persisted row (preserved for backwards-compat with
 * the original "expense subscription" model): `averageAmountCents` is
 * POSITIVE for recurring outflows (e.g. Netflix) and NEGATIVE for recurring
 * inflows (e.g. payroll). The forecast layer reads the sign to bucket each
 * row into income vs spending.
 *
 * Currency: an average never mixes units. Each series is split by currency
 * (upper-cased, so `usd` and `USD` are one), and the currency of its latest
 * charge that still forms a series is the one stored: a subscription that
 * moved from USD to EUR switches to EUR once it has enough EUR charges, and
 * meanwhile keeps its USD average labelled USD. The row's `currency` names the
 * unit of `average_amount_cents`, so readers never infer it from transactions.
 *
 * Persistence reconciles by series key (see `seriesKeyFor`): a series found
 * again keeps its row and id, with its derived fields updated; the user's own
 * pause/resume (`user_status`) is never overwritten; a series no longer found
 * is deleted unless the user set a status on it. One batch per run.
 *
 * A row kept that way can't get its currency from a run, so a row from before
 * the currency column would stay of unknown unit. Its stored average can't be
 * labelled from today's charges (an import undo may have deleted the ones it
 * came from), so the run rebuilds the average AND its currency together from
 * the series' latest charges, the way detection picks a series' currency.
 * With no charges left, the row stays unknown.
 */

export interface DetectedSubscription {
  /** Direction + normalized merchant; identifies the series across runs. */
  seriesKey: string;
  merchantName: string;
  averageAmountCents: number;
  /** Upper-case ISO 4217 code of `averageAmountCents` and of every charge averaged. */
  currency: string;
  frequencyDays: number;
  lastSeenAt: Date;
  categoryId: number | null;
  occurrences: number;
  isActive: boolean;
}

interface CandidateTx {
  date: Date;
  amountCents: number;
  categoryId: number | null;
}

const KNOWN_CADENCES_DAYS = [7, 14, 30, 90, 365] as const;
const CADENCE_TOLERANCE = 0.15;
const MAX_AMOUNT_COV_OUT = 0.15;
// Salary-style deposits are very stable; tighter CoV avoids classifying ad-hoc
// transfers from friends/family as "recurring income".
const MAX_AMOUNT_COV_IN = 0.05;
const MIN_OCCURRENCES = 3;

/**
 * The series key of a merchant name and an amount's direction: `-` for money
 * out, `+` for money in, then the normalized name. Null when nothing is left
 * after normalizing.
 */
export function seriesKeyFor(merchant: string, amountCents: number): string | null {
  const base = normalizeMerchant(merchant);
  return base ? `${amountCents >= 0 ? "+" : "-"}${base}` : null;
}

/** Returns the closest known cadence (in days) if within tolerance, else null. */
function snapCadence(medianGapDays: number): number | null {
  for (const cadence of KNOWN_CADENCES_DAYS) {
    const ratio = Math.abs(medianGapDays - cadence) / cadence;
    if (ratio <= CADENCE_TOLERANCE) return cadence;
  }
  return null;
}

function modeCategoryId(txs: CandidateTx[]): number | null {
  const counts = new Map<number, number>();
  for (const t of txs) {
    if (t.categoryId == null) continue;
    counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1);
  }
  let bestId: number | null = null;
  let bestCount = 0;
  for (const [id, c] of counts) {
    if (c > bestCount) {
      bestId = id;
      bestCount = c;
    }
  }
  return bestId;
}

/**
 * Pure analysis step — used by tests so we don't need to seed the DB.
 *
 * Caller groups transactions by merchant AND sign (don't mix inflows with
 * outflows — they're independent series); this evaluates a single series and
 * returns either a detected subscription or null.
 *
 * The returned `averageAmountCents` is POSITIVE for outflow series and
 * NEGATIVE for inflow series (this is the existing storage convention; the
 * forecast layer reads the sign to know which bucket to add the value to).
 */
export function evaluateMerchant(
  merchantDisplayName: string,
  txs: CandidateTx[],
  now: Date = new Date(),
): Omit<DetectedSubscription, "seriesKey" | "currency"> | null {
  if (txs.length < MIN_OCCURRENCES) return null;
  const sorted = [...txs].sort((a, b) => a.date.getTime() - b.date.getTime());

  // Inter-transaction gaps in days.
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const ms = sorted[i]!.date.getTime() - sorted[i - 1]!.date.getTime();
    gaps.push(ms / (1000 * 60 * 60 * 24));
  }
  if (gaps.length === 0) return null;
  const medianGap = median(gaps);
  const cadence = snapCadence(medianGap);
  if (cadence == null) return null;

  // The series is single-signed per the caller contract. Persisted convention:
  // positive = outflow, negative = inflow — so we flip the source sign.
  const isInflow = sorted[0]!.amountCents > 0;
  const storedSign = isInflow ? -1 : 1;

  // Amount stability: coefficient of variation = stddev / mean (on absolute
  // values so the sign convention doesn't break the math).
  const amounts = sorted.map((t) => Math.abs(t.amountCents));
  const meanAmount = mean(amounts);
  if (meanAmount <= 0) return null;
  const cov = stdDev(amounts) / meanAmount;
  const maxCov = isInflow ? MAX_AMOUNT_COV_IN : MAX_AMOUNT_COV_OUT;
  if (cov > maxCov) return null;

  const lastSeenAt = sorted[sorted.length - 1]!.date;
  const ageDays = (now.getTime() - lastSeenAt.getTime()) / (1000 * 60 * 60 * 24);
  // Cancelled if we've missed more than ~1.5 cycles since the last hit.
  const isActive = ageDays <= cadence * 1.5;

  return {
    merchantName: merchantDisplayName,
    averageAmountCents: Math.round(meanAmount) * storedSign,
    frequencyDays: cadence,
    lastSeenAt,
    categoryId: modeCategoryId(sorted),
    occurrences: sorted.length,
    isActive,
  };
}

/** One series' charges in one currency, with the latest charge's spelling. */
interface CurrencyGroup {
  display: string;
  latestDate: number;
  txs: CandidateTx[];
}

/**
 * Evaluates one series split by currency: the currency charged most recently
 * wins if its charges alone form a series; otherwise the next most recent,
 * and so on. Never averages across currencies.
 */
function evaluateSeries(
  byCurrency: Map<string, CurrencyGroup>,
  now: Date,
): Omit<DetectedSubscription, "seriesKey"> | null {
  const newestFirst = [...byCurrency].sort(([, a], [, b]) => b.latestDate - a.latestDate);
  for (const [currency, g] of newestFirst) {
    const result = evaluateMerchant(g.display, g.txs, now);
    if (result) return { currency, ...result };
  }
  return null;
}

interface DetectOptions {
  /** Owner whose transactions/subscriptions this pass operates on. */
  userId: number;
  lookbackDays?: number;
  now?: Date;
  /**
   * Series keys whose charges were just deleted (an undo). A kept series among
   * them gets its average again from the charges that are left, even if its
   * latest charge is still there. "kept" rebuilds every kept series.
   */
  rebuild?: ReadonlySet<string> | "kept";
}

/**
 * Run detection over the DB and persist results. Returns the detected list.
 *
 * Idempotent: rows are reconciled by series key (`reconcile` below), so ids
 * are stable across runs and the user's pause/resume survives them.
 *
 * `lookbackDays` defaults to 270 (~9 months), not the cadence span itself.
 * `MIN_OCCURRENCES` is evaluated only on transactions inside this window, so a
 * monthly subscription that quietly lapsed needs at least 3 of its charges to
 * still fall within it — with a 180-day window, a series whose last charge was
 * more than ~150 days ago keeps only 1-2 charges in range and silently stops
 * being detected at all (not just marked inactive). 270 days gives a monthly
 * series several months of slack after it stops before it drops out of view
 * entirely; it still won't catch quarterly/yearly cadences reliably (those
 * need a much longer window to accumulate 3 occurrences) — pass a larger
 * `lookbackDays` explicitly if that's needed.
 */
/**
 * Series a run was asked to rebuild but failed to, by user, each with the
 * generation it was last owed at. The next run for that user rebuilds them
 * too, whoever starts it (a sync, an import, another edit), so a failed
 * refresh after an edit is repaired by the next one. A run that succeeds
 * clears only what was owed when it started: a failure recorded while it was
 * still writing stays owed. Kept in memory: a restart loses them, and the
 * daily job, whose "kept" run rebuilds every series, makes up for it.
 */
const pendingRebuild = new Map<number, Map<string, number>>();
let generation = 0;

export async function detectRecurringSubscriptions(
  opts: DetectOptions,
): Promise<DetectedSubscription[]> {
  const { userId } = opts;
  const startedAt = generation;
  const owed = pendingRebuild.get(userId);
  const rebuild: ReadonlySet<string> | "kept" =
    opts.rebuild === "kept" ? "kept" : new Set([...(owed?.keys() ?? []), ...(opts.rebuild ?? [])]);
  try {
    const detected = await detectOnce({ ...opts, rebuild });
    settleRebuilds(userId, rebuild, startedAt);
    return detected;
  } catch (err) {
    if (rebuild !== "kept" && rebuild.size > 0) {
      generation += 1;
      const left = pendingRebuild.get(userId) ?? new Map<string, number>();
      for (const key of rebuild) left.set(key, generation);
      pendingRebuild.set(userId, left);
    }
    throw err;
  }
}

/** Clears the rebuilds a run covered, if they were owed when it started. */
function settleRebuilds(userId: number, done: ReadonlySet<string> | "kept", startedAt: number) {
  const left = pendingRebuild.get(userId);
  if (!left) return;
  for (const [key, owedAt] of left) {
    if ((done === "kept" || done.has(key)) && owedAt <= startedAt) left.delete(key);
  }
  if (left.size === 0) pendingRebuild.delete(userId);
}

/** Test hook: the keys still owed to a user. */
export function pendingRebuildFor(userId: number): ReadonlySet<string> {
  return new Set(pendingRebuild.get(userId)?.keys() ?? []);
}

async function detectOnce(opts: DetectOptions): Promise<DetectedSubscription[]> {
  const { userId } = opts;
  const lookbackDays = opts.lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000);

  // Another writer (an ingest, an undo) can change the transactions between
  // this read and the write: the write is then refused and detection runs
  // again on what is there now, so a stale result never overwrites a newer one.
  for (let attempt = 1; ; attempt++) {
    const [[snapshot], rows] = await db.batch([
      db.all<{ value: string }>(sql`select ${inputsSnapshot(userId)} as "value"`),
      db
        .select({
          merchantName: transactions.merchantName,
          rawDescription: transactions.rawDescription,
          bookingDate: transactions.bookingDate,
          amountCents: transactions.amountCents,
          currency: transactions.currency,
          categoryId: transactions.categoryId,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            gte(transactions.bookingDate, since),
            isNotNull(transactions.merchantName),
            // Money moved between the user's own accounts: no one is paid.
            isNull(transactions.transferGroupId),
          ),
        ),
    ]);
    const detected = detectInRows(rows, now);
    if (await reconcile(userId, detected, snapshot?.value ?? "", opts.rebuild)) return detected;
    if (attempt === MAX_RECONCILE_ATTEMPTS) {
      throw new Error("recurring detection: the data kept changing during detection");
    }
  }
}

/** How far back detection looks for a series' charges by default. */
const DEFAULT_LOOKBACK_DAYS = 270;

/** How many times detection re-reads after its write was refused as stale. */
const MAX_RECONCILE_ATTEMPTS = 3;

/**
 * A fingerprint of what detection works from. The user's transactions: it
 * changes on any insert or delete, when an amount or a category is edited, and
 * when one is marked as a transfer or no longer is (row count, highest id,
 * amount total; every row's category, listed in id order, since a sum of
 * them could take one assignment for another; and the ids of the
 * transfer-linked rows, listed in order for the same reason). And which subscriptions the
 * user paused or resumed, since those are kept, and rebuilt, instead of
 * deleted.
 */
function inputsSnapshot(userId: number) {
  return sql<string>`(select count(*) || ':' || coalesce(max("id"), 0) || ':' || total("amount_cents")  from "transactions" where "user_id" = ${userId}) || ':' || (select coalesce(group_concat("id" || '=' || "category_id", ',' order by "id"), '') from "transactions" where "user_id" = ${userId} and "category_id" is not null) || ':' || (select coalesce(group_concat("id", ',' order by "id"), '') from "transactions" where "user_id" = ${userId} and "transfer_group_id" is not null) || ':' || (select coalesce(sum("id"), 0) from "recurring_subscriptions" where "user_id" = ${userId} and "user_status" is not null)`;
}

interface CandidateRow {
  merchantName: string | null;
  rawDescription: string;
  bookingDate: Date;
  amountCents: number;
  currency: string;
  categoryId: number | null;
}

/** The series found in `rows` (see `evaluateSeries`); pure. */
function detectInRows(rows: readonly CandidateRow[], now: Date): DetectedSubscription[] {
  // Group by normalized merchant name AND sign — a series mixing inflows and
  // outflows under the same merchant (e.g. a refund) would corrupt the cadence
  // / stability stats. Keying with a sign suffix keeps them independent.
  // Within a series, charges are split by currency for the same reason.
  const series = new Map<string, Map<string, CurrencyGroup>>();
  for (const r of rows) {
    if (r.amountCents === 0) continue;
    const display = (r.merchantName ?? r.rawDescription).trim();
    const key = seriesKeyFor(display, r.amountCents);
    if (!key) continue;
    const currency = r.currency.toUpperCase();
    const byCurrency = series.get(key) ?? new Map<string, CurrencyGroup>();
    series.set(key, byCurrency);
    const existing = byCurrency.get(currency);
    const tx: CandidateTx = {
      date: r.bookingDate,
      amountCents: r.amountCents,
      categoryId: r.categoryId,
    };
    if (existing) {
      existing.txs.push(tx);
      if (tx.date.getTime() > existing.latestDate) {
        existing.latestDate = tx.date.getTime();
        existing.display = display;
      }
    } else {
      byCurrency.set(currency, { display, latestDate: tx.date.getTime(), txs: [tx] });
    }
  }

  const detected: DetectedSubscription[] = [];
  for (const [seriesKey, byCurrency] of series) {
    const found = evaluateSeries(byCurrency, now);
    if (found) detected.push({ seriesKey, ...found });
  }
  return detected;
}

/**
 * Bring the user's rows in line with `detected`, in one batch:
 *  1. rows from before series keys get theirs (keeping their id) when their
 *     series was found again;
 *  2. every detected series is upserted on `(user_id, series_key)`; the
 *     effective `is_active` is the user's status when set, else detection's;
 *  3. rows whose series was not found are deleted, unless the user set a
 *     status on them;
 *  4. a row kept that way whose stored average its series' charges no longer
 *     support gets its average, currency and last-seen date rebuilt
 *     (`keptRowRebuilds`).
 *
 * The batch starts with a guard that fails it, writing nothing, when the
 * user's data no longer matches `snapshot` (it changed since detection read
 * it). Returns false in that case.
 */
async function reconcile(
  userId: number,
  detected: DetectedSubscription[],
  snapshot: string,
  rebuild: ReadonlySet<string> | "kept" = new Set(),
): Promise<boolean> {
  const keys = new Set(detected.map((d) => d.seriesKey));
  const existing = await db
    .select({
      id: recurringSubscriptions.id,
      seriesKey: recurringSubscriptions.seriesKey,
      merchantName: recurringSubscriptions.merchantName,
      averageAmountCents: recurringSubscriptions.averageAmountCents,
      currency: recurringSubscriptions.currency,
      lastSeenAt: recurringSubscriptions.lastSeenAt,
      userStatus: recurringSubscriptions.userStatus,
    })
    .from(recurringSubscriptions)
    .where(eq(recurringSubscriptions.userId, userId));

  // 1. Stored convention: positive average = money out, so negate for the key.
  const taken = new Set(existing.flatMap((r) => (r.seriesKey ? [r.seriesKey] : [])));
  const adoptKey: BatchItem<"sqlite">[] = [];
  for (const r of existing) {
    if (r.seriesKey) continue;
    const key = seriesKeyFor(r.merchantName, -r.averageAmountCents);
    if (!key || !keys.has(key) || taken.has(key)) continue;
    taken.add(key);
    adoptKey.push(
      db
        .update(recurringSubscriptions)
        .set({ seriesKey: key })
        .where(
          and(
            eq(recurringSubscriptions.userId, userId),
            eq(recurringSubscriptions.id, r.id),
            isNull(recurringSubscriptions.seriesKey),
          ),
        ),
    );
  }

  // 2.
  const upserts = detected.map((d) =>
    db
      .insert(recurringSubscriptions)
      .values({
        userId,
        seriesKey: d.seriesKey,
        merchantName: d.merchantName,
        averageAmountCents: d.averageAmountCents,
        currency: d.currency,
        frequencyDays: d.frequencyDays,
        lastSeenAt: d.lastSeenAt,
        categoryId: d.categoryId,
        isActive: d.isActive,
      })
      .onConflictDoUpdate({
        target: [recurringSubscriptions.userId, recurringSubscriptions.seriesKey],
        set: {
          merchantName: d.merchantName,
          averageAmountCents: d.averageAmountCents,
          currency: d.currency,
          frequencyDays: d.frequencyDays,
          lastSeenAt: d.lastSeenAt,
          categoryId: d.categoryId,
          isActive: sql`case when "recurring_subscriptions"."user_status" is null then excluded."is_active" else "recurring_subscriptions"."user_status" = 'active' end`,
        },
      }),
  );

  // 3.
  const vanished = db
    .delete(recurringSubscriptions)
    .where(
      and(
        eq(recurringSubscriptions.userId, userId),
        isNull(recurringSubscriptions.userStatus),
        keys.size > 0
          ? or(
              isNull(recurringSubscriptions.seriesKey),
              notInArray(recurringSubscriptions.seriesKey, [...keys]),
            )
          : undefined,
      ),
    );

  // 4.
  const rebuilds = await keptRowRebuilds(userId, existing, keys, rebuild);

  // SQLite has no RAISE outside triggers: json() of a non-JSON string is the
  // error that aborts the batch, evaluated only when the snapshot differs.
  const guard = db.run(
    sql`select case when ${inputsSnapshot(userId)} = ${snapshot} then 1 else json(${STALE}) end`,
  );
  try {
    await db.batch([guard, ...adoptKey, ...upserts, vanished, ...rebuilds]);
    return true;
  } catch (err) {
    if (isStale(err)) return false;
    throw err;
  }
}

const STALE = "stale snapshot";

/** How many of a series' latest charges rebuild a kept row's average. */
export const REBUILD_CHARGES = 3;

/**
 * Updates for a kept row (one the user set a status on, whose series this run
 * didn't find) whose average the remaining charges don't support. An import
 * undo deletes charges and keeps the row, so its average can come from charges
 * that are gone. That shows as an unknown currency, the charge it was last
 * seen on missing, or fewer charges in its currency than a series needs.
 *
 * The average, currency and last-seen date are rebuilt together, from the mean
 * of up to `REBUILD_CHARGES` of the newest charges in its own currency, or in
 * the currency of its latest charge when none is left in its own. The stored
 * average is never relabelled on its own. With no charges left nothing says
 * what the average is in, so its currency becomes unknown and totals leave it
 * out, saying so, until the series is found again. Any other row, such as one
 * that simply stopped being charged, is kept as it is.
 *
 * The read covers all the user's transactions; the batch's guard refuses the
 * write if they changed since detection read them.
 */
async function keptRowRebuilds(
  userId: number,
  existing: readonly {
    id: number;
    seriesKey: string | null;
    merchantName: string;
    averageAmountCents: number;
    currency: string | null;
    lastSeenAt: Date;
    userStatus: string | null;
  }[],
  detectedKeys: ReadonlySet<string>,
  rebuild: ReadonlySet<string> | "kept",
): Promise<BatchItem<"sqlite">[]> {
  const kept = existing.flatMap((r) => {
    if (r.userStatus === null) return [];
    const key = r.seriesKey ?? seriesKeyFor(r.merchantName, -r.averageAmountCents);
    // A series found again gets its average and currency from the upsert.
    return key && !detectedKeys.has(key) ? [{ ...r, key }] : [];
  });
  if (kept.length === 0) return [];

  const rows = await db
    .select({
      merchantName: transactions.merchantName,
      bookingDate: transactions.bookingDate,
      amountCents: transactions.amountCents,
      currency: transactions.currency,
      transfer: sql<number>`${transactions.transferGroupId} is not null`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNotNull(transactions.merchantName),
        sql`${transactions.amountCents} <> 0`,
      ),
    );
  const wanted = new Set(kept.map((k) => k.key));
  const chargesByKey = new Map<string, { date: number; amountCents: number; currency: string }[]>();
  // When each series' charges that are now transfers were booked: one could
  // be in the stored average only if detection could still see it.
  const transferDates = new Map<string, number[]>();
  for (const r of rows) {
    const key = seriesKeyFor(r.merchantName ?? "", r.amountCents);
    if (!key || !wanted.has(key)) continue;
    if (Number(r.transfer)) {
      transferDates.set(key, [...(transferDates.get(key) ?? []), r.bookingDate.getTime()]);
      continue;
    }
    const list = chargesByKey.get(key) ?? [];
    list.push({
      date: r.bookingDate.getTime(),
      amountCents: r.amountCents,
      currency: r.currency.toUpperCase(),
    });
    chargesByKey.set(key, list);
  }

  return kept.flatMap(({ id, key, currency: stored, lastSeenAt }) => {
    const newestFirst = (chargesByKey.get(key) ?? []).sort((x, y) => y.date - x.date);
    const target = and(
      eq(recurringSubscriptions.userId, userId),
      eq(recurringSubscriptions.id, id),
    );
    const own = newestFirst.filter((c) => c.currency === stored?.toUpperCase());
    const currency = (own[0] ?? newestFirst[0])?.currency;
    if (!currency) {
      return stored === null
        ? []
        : [db.update(recurringSubscriptions).set({ currency: null }).where(target)];
    }
    const seen = own.some((c) => c.date === lastSeenAt.getTime());
    // Unchanged unless an undo took some of its charges: its average may be theirs.
    const asked = rebuild === "kept" || rebuild.has(key);
    // A transfer older than the window the average was last worked out over
    // never counted in it: on its own it is no reason to rebuild.
    const last = lastSeenAt.getTime();
    const lostToTransfers = (transferDates.get(key) ?? []).some(
      (d) => d <= last && d >= last - DEFAULT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
    );
    if (seen && own.length >= MIN_OCCURRENCES && !asked && !lostToTransfers) {
      return [];
    }
    const latest = newestFirst.filter((c) => c.currency === currency).slice(0, REBUILD_CHARGES);
    const rebuilt = {
      // Stored convention: positive average = money out.
      averageAmountCents: Math.round(-mean(latest.map((c) => c.amountCents))),
      currency,
      lastSeenAt: new Date(latest[0]?.date ?? lastSeenAt.getTime()),
    };
    return [db.update(recurringSubscriptions).set(rebuilt).where(target)];
  });
}

/** The guard's error: SQLite's "malformed JSON", anywhere in the cause chain. */
function isStale(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (/malformed JSON/i.test(e.message)) return true;
  }
  return false;
}
