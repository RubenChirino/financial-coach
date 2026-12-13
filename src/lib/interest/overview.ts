import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { type AccountPurpose, accounts } from "@/db/schema";
import { getAccountSeries } from "@/lib/accounts/account-series";
import { converter } from "@/lib/accounts/balances";
import { utcDay } from "@/lib/accounts/series";
import { accountIsVisible } from "@/lib/dashboard/summary";
import { buildInterestView, type InterestView } from "./accrual";
import { ratePeriodsFor } from "./rates";

const DAY_MS = 86_400_000;
/** The longest history `getAccountSeries` gives. */
const MAX_DAYS = 730;

/**
 * The interest overview of every account that has, or had, a rate, keyed by
 * account id; or of the ones in `accountIds`. Balances come from the same
 * daily series the account charts use, from the first rate's day on, leaving
 * out the days the series can't vouch for (`reliableFrom`): after a currency
 * change, the days before it only repeat a balance in the new currency.
 */
export async function getInterestViews(
  userId: number,
  opts?: { accountIds?: readonly number[]; now?: Date },
): Promise<Map<number, InterestView>> {
  const now = opts?.now ?? new Date();
  const periods = await ratePeriodsFor(userId, opts?.accountIds);
  const out = new Map<number, InterestView>();
  if (periods.size === 0) return out;

  const today = utcDay(now);
  const firstDay = [...periods.values()]
    .flatMap((list) => list.filter((p) => p.rateBps !== null).map((p) => p.from))
    // biome-ignore lint/complexity/useMathMinMax: "YYYY-MM-DD" strings, not numbers.
    .reduce((a, b) => (b < a ? b : a), today);
  const days = Math.min(
    MAX_DAYS,
    Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / DAY_MS) +
      1,
  );
  const series = await getAccountSeries(userId, { days, accountIds: [...periods.keys()], now });

  for (const [accountId, list] of periods) {
    const s = series.get(accountId);
    if (!s) continue; // deleted in between
    const view = buildInterestView({
      currency: s.currency,
      points: s.points,
      periods: list,
      balanceCents: s.points.at(-1)?.balanceCents ?? 0,
      knownFrom: s.reliableFrom,
      today,
    });
    if (view) out.set(accountId, view);
  }
  return out;
}

export interface InterestSummaryAccount {
  id: number;
  name: string;
  purpose: AccountPurpose | null;
  currency: string;
  balanceCents: number;
  rateBps: number;
  /** This month, earned so far plus the rest expected, in the account's currency. */
  thisMonthCents: number;
  next12Cents: number;
}

export interface InterestSummary {
  home: string;
  /** In `home`; accounts with no exchange rate are left out and counted. */
  thisMonthCents: number;
  next12Cents: number;
  totalEarnedCents: number;
  unconverted: number;
  /** Accounts earning now, highest rate first. */
  accounts: InterestSummaryAccount[];
}

/**
 * What all accounts earning interest now add up to, in the home currency; null
 * when none do. Only the accounts the app lists (`accountIsVisible`), so each
 * one here can be opened on /banks.
 */
export async function getInterestSummary(
  userId: number,
  home: string,
  opts?: { now?: Date },
): Promise<InterestSummary | null> {
  const views = await getInterestViews(userId, opts);
  const earning = [...views].filter(([, v]) => v.rateBps !== null && v.rateBps > 0);
  if (earning.length === 0) return null;
  const rows = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      purpose: accounts.purpose,
      balanceCents: accounts.balanceCents,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, userId),
        accountIsVisible,
        inArray(
          accounts.id,
          earning.map(([id]) => id),
        ),
      ),
    );
  if (rows.length === 0) return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const convert = await converter(
    earning.map(([, v]) => v.currency),
    home,
  );

  let thisMonthCents = 0;
  let next12Cents = 0;
  let totalEarnedCents = 0;
  let unconverted = 0;
  const list: InterestSummaryAccount[] = [];
  for (const [id, v] of earning) {
    const row = byId.get(id);
    if (!row) continue;
    const thisMonth = v.thisMonth.earnedCents + v.thisMonth.projectedCents;
    list.push({
      id,
      name: row.name,
      purpose: row.purpose,
      currency: v.currency,
      balanceCents: row.balanceCents,
      rateBps: v.rateBps ?? 0,
      thisMonthCents: thisMonth,
      next12Cents: v.next[12],
    });
    const m = convert(thisMonth, v.currency);
    const n = convert(v.next[12], v.currency);
    const t = convert(v.totalEarnedCents, v.currency);
    if (m === null || n === null || t === null) {
      unconverted += 1;
      continue;
    }
    thisMonthCents += m;
    next12Cents += n;
    totalEarnedCents += t;
  }
  list.sort((a, b) => b.rateBps - a.rateBps);
  return { home, thisMonthCents, next12Cents, totalEarnedCents, unconverted, accounts: list };
}
