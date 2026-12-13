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
 * out the days the series can't vouch for (`reliableFrom`) and the ones before
 * the account was last in another currency (`sameCurrencyFrom`), whose points
 * are only worked out from later balances.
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
      knownFrom: s.sameCurrencyFrom > s.reliableFrom ? s.sameCurrencyFrom : s.reliableFrom,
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
  /** The money earning interest by what it's for, in `home`, with its average rate. */
  byPurpose: { purpose: AccountPurpose; balanceCents: number; rateBps: number }[];
}

/**
 * What all accounts earning interest now add up to, in the home currency; null
 * when none do. Only the bank and cash accounts the app lists
 * (`accountIsVisible`), so each one here can be opened on /banks.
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
      currency: accounts.currency,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, userId),
        accountIsVisible,
        // A rate left on an account that no longer holds money earns nothing.
        inArray(accounts.kind, ["bank", "cash"]),
        inArray(
          accounts.id,
          earning.map(([id]) => id),
        ),
      ),
    );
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
  const earningByPurpose = new Map<AccountPurpose, { balanceCents: number; weighted: number }>();
  for (const [id, v] of earning) {
    const row = byId.get(id);
    // Edited into another currency since its view was read: the two don't go together.
    if (!row || row.currency.toUpperCase() !== v.currency) continue;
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
    const held = convert(Math.max(0, row.balanceCents), v.currency);
    if (m === null || n === null || t === null || held === null) {
      unconverted += 1;
      continue;
    }
    const purpose = row.purpose ?? "spending";
    const sum = earningByPurpose.get(purpose) ?? { balanceCents: 0, weighted: 0 };
    sum.balanceCents += held;
    sum.weighted += held * (v.rateBps ?? 0);
    earningByPurpose.set(purpose, sum);
    thisMonthCents += m;
    next12Cents += n;
    totalEarnedCents += t;
  }
  if (list.length === 0) return null;
  list.sort((a, b) => b.rateBps - a.rateBps);
  const byPurpose = [...earningByPurpose]
    .filter(([, h]) => h.balanceCents > 0)
    .map(([purpose, h]) => ({
      purpose,
      balanceCents: h.balanceCents,
      rateBps: Math.round(h.weighted / h.balanceCents),
    }));
  return {
    home,
    thisMonthCents,
    next12Cents,
    totalEarnedCents,
    unconverted,
    accounts: list,
    byPurpose,
  };
}
