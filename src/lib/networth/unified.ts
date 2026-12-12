import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts } from "@/db/schema";
import { type AccountSeries, getAccountSeries } from "@/lib/accounts/account-series";
import { converter, ensureFxRates, homeCurrencyOf } from "@/lib/accounts/balances";
import { utcDay } from "@/lib/accounts/series";
import { accountIsVisible } from "@/lib/dashboard/summary";
import { loadFxTable } from "@/lib/investments/fx";
import {
  buildNetWorthBreakdown,
  type DatedValue,
  mergeNetWorth,
  type NetWorthBreakdown,
  type UnifiedPoint,
} from "./breakdown";

/**
 * Net worth by line (spending, emergency, savings, investment accounts, the
 * Investments portfolio, property, vehicles, other, debts), in the home
 * currency at the latest stored rate. The caller passes the portfolio's
 * current value (`getPortfolio(...).totals.valueCents`), or null when
 * Investments is off, so a page that already loaded the portfolio does not
 * load it twice. `home` is the currency that value is in: the accounts are
 * converted to the same one, even if the setting changed since.
 * `accountHomeCents` has each account's part of it, at the same rates (null
 * without one).
 */
export async function getNetWorthBreakdown(
  userId: number,
  opts: { portfolioCents: number | null; home?: string },
): Promise<NetWorthBreakdown & { accountHomeCents: Map<number, number | null> }> {
  const [home, rows] = await Promise.all([
    opts.home ?? homeCurrencyOf(userId),
    db
      .select({
        id: accounts.id,
        kind: accounts.kind,
        purpose: accounts.purpose,
        balanceCents: accounts.balanceCents,
        currency: accounts.currency,
      })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), accountIsVisible)),
  ]);
  const currencies = rows.map((r) => r.currency);
  await ensureFxRates(currencies, home);
  const convert = await converter(currencies, home);
  const inHome = rows.map((r) => ({ ...r, homeCents: convert(r.balanceCents, r.currency) }));
  return {
    ...buildNetWorthBreakdown({
      currency: home,
      accounts: inHome.map(({ kind, purpose, homeCents }) => ({ kind, purpose, homeCents })),
      portfolioCents: opts.portfolioCents,
    }),
    accountHomeCents: new Map(inHome.map((r) => [r.id, r.homeCents])),
  };
}

export interface UnifiedNetWorthSeries {
  currency: string;
  points: UnifiedPoint[];
  /** Some account balances were worked out from transactions, not snapshots. */
  approximate: boolean;
  /**
   * The first day any account has a snapshot or a transaction, or the
   * portfolio a value. Points before it only repeat it; null with no data.
   */
  knownFrom: string | null;
  /**
   * Some account has no record as far back as `knownFrom`, so it is drawn at
   * its first known balance until it has one. One account added today would
   * otherwise take the whole line away; whoever draws it should say so.
   */
  backfilled: boolean;
  /**
   * The first day every account has a record for (or had nothing to add), with
   * no payment in another currency after it that couldn't be worked back. For a
   * reader that can't say a balance is uncertain. `knownFrom` or later.
   */
  coveredFrom: string | null;
  /**
   * `knownFrom`, or the first day after which no account has a payment in
   * another currency that couldn't be worked back. Points before it are
   * wrong, not just estimated, so a chart leaves them out.
   */
  reliableFrom: string | null;
}

/** Every account's balance added up day by day, in the currency `rateOn` converts to. */
function accountsByDay(
  series: readonly AccountSeries[],
  rateOn: (currency: string, date: string) => number | undefined,
): (DatedValue & { complete: boolean })[] {
  const byDay = new Map<string, DatedValue & { complete: boolean }>();
  for (const s of series) {
    for (const p of s.points) {
      const rate = rateOn(s.currency, p.date);
      const day = byDay.get(p.date) ?? { date: p.date, cents: 0, complete: true };
      if (rate !== undefined) day.cents += Math.round(p.balanceCents * rate);
      else if (p.balanceCents !== 0) day.complete = false;
      byDay.set(p.date, day);
    }
  }
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Net worth for every day of the last `days` days (default 365): each
 * account's daily balance (see `getAccountSeries`) converted at that day's
 * stored rate, plus the portfolio's daily value when the caller passes one
 * (with `home`, the currency it is in).
 * A day where a non-zero balance has no rate on or before it leaves that
 * balance out and is marked incomplete.
 */
export async function getUnifiedNetWorthSeries(
  userId: number,
  opts?: { days?: number; portfolio?: readonly DatedValue[]; now?: Date; home?: string },
): Promise<UnifiedNetWorthSeries> {
  const now = opts?.now ?? new Date();
  const days = opts?.days ?? 365;
  const [home, series] = await Promise.all([
    opts?.home ?? homeCurrencyOf(userId),
    getAccountSeries(userId, { days, now }),
  ]);
  const all = [...series.values()];
  const foreign = [...new Set(all.map((s) => s.currency))].filter((c) => c !== home);
  const firstDay = all[0]?.points[0]?.date;
  const fx =
    foreign.length > 0 && firstDay ? await loadFxTable([home, ...foreign], firstDay) : null;

  const accountPoints = accountsByDay(all, (currency, date) =>
    currency === home ? 1 : fx?.rate(currency, home, date)?.rate,
  );
  // The window the accounts cover. A portfolio can go back further, but a day
  // without the accounts would be the portfolio alone, not net worth.
  // Without accounts, the window is the one asked for.
  const from = firstDay ?? utcDay(now.getTime() - (days - 1) * 86_400_000);
  const portfolio = opts?.portfolio ?? [];
  // Nor are there account days then to carry its last earlier value into.
  const before = all.length === 0 ? portfolio.filter((p) => p.date <= from).at(-1) : undefined;
  const merged = mergeNetWorth(
    accountPoints,
    before
      ? [{ date: from, cents: before.cents }, ...portfolio.filter((p) => p.date > from)]
      : portfolio,
  );
  const firstDays = [...all.map((s) => s.knownFrom), ...portfolio.map((p) => p.date)];
  const earliest = firstDays.reduce<string | null>((a, b) => (a === null || b < a ? b : a), null);
  const knownFrom = earliest !== null && earliest < from ? from : earliest;
  const latest = (days: readonly string[]) =>
    days.reduce((a, b) => (a !== null && b > a ? b : a), knownFrom);
  const mixed = all.filter((s) => s.mixedCurrency).map((s) => s.reliableFrom);
  const recorded = all.filter((s) => s.points[0]?.balanceCents !== 0).map((s) => s.knownFrom);
  return {
    currency: home,
    points: merged.filter((p) => p.date >= from),
    approximate: all.some((s) => s.approximate),
    knownFrom,
    backfilled: latest(recorded) !== knownFrom,
    coveredFrom: latest([...recorded, ...mixed]),
    reliableFrom: latest(mixed),
  };
}
