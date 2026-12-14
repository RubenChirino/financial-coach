import "server-only";

import { and, desc, eq, gt, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  type AccountPurpose,
  accounts,
  budgets,
  categories,
  institutions,
  requisitions,
  transactions,
} from "@/db/schema";
import { converter, ensureFxRates, homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import { knownConsentExpiry } from "@/lib/accounts/consent";
import { IMPORTED_INSTITUTION_GCID } from "@/lib/accounts/local-institutions";
import { monthRange } from "@/lib/dates";
import { accountsWithRateHistory, currentRates } from "@/lib/interest/rates";
import { type CurrencySums, targetInHome, totalsInHome } from "@/lib/transactions/totals";

/**
 * A caller's own clock and home currency. A page reads its figures one after
 * another: without them, a read past midnight at a month's end, or after the
 * home currency changed in another tab, would describe something else.
 */
export interface ReadAt {
  now?: Date;
  home?: string;
}

export interface MonthSummary {
  month: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  txCount: number;
  /** The user's home currency: every amount above is converted into it. */
  currency: string;
  /** Currencies left out of the amounts because no exchange rate is stored yet. */
  unconverted: string[];
}

export interface CategoryBreakdown {
  categoryId: number;
  slug: string;
  nameEs: string;
  nameEn: string;
  icon: string;
  color: string;
  /** In the user's home currency, like the budget it is compared with. */
  spentCents: number;
  /** In the home currency too; null without a budget, or while its currency has no rate. */
  budgetMonthlyCents: number | null;
  txCount: number;
  /** Currencies left out of `spentCents` because no exchange rate is stored yet. */
  unconverted: string[];
}

export interface AccountsTotal {
  /** Every visible account, converted to `currency` (the user's home currency). */
  totalCents: number;
  currency: string;
  accountCount: number;
  /** Accounts in a currency with no stored rate, left out of `totalCents`. */
  unconverted: number;
}

/**
 * Income/expense totals per calendar month (UTC), for the months at offsets
 * `from`..`to` (0 = current, -1 = previous), oldest first, zero-filled — in
 * ONE grouped query, however many months. Internal transfers are excluded:
 * they are neither income nor expense. Sums are kept per currency and each
 * converted to the user's home currency at the latest stored rate; a currency
 * without a rate is left out and listed in `unconverted`.
 */
export async function getMonthSummaries(
  userId: number,
  from: number,
  to = from,
  at: ReadAt = {},
): Promise<MonthSummary[]> {
  // One reference date for the bounds and the labels: the reads below can
  // cross into the next month.
  const now = at.now ?? new Date();
  const first = monthRange(from, now);
  const last = monthRange(to, now);
  const month = sql<string>`strftime('%Y-%m', ${transactions.bookingDate} / 1000, 'unixepoch')`;
  const [home, rows] = await Promise.all([
    at.home ?? homeCurrencyOf(userId),
    db
      .select({
        month,
        currency: transactions.currency,
        income: sql<number>`coalesce(sum(case when ${transactions.amountCents} > 0 then ${transactions.amountCents} else 0 end), 0)`,
        expense: sql<number>`coalesce(sum(case when ${transactions.amountCents} < 0 then -${transactions.amountCents} else 0 end), 0)`,
        count: sql<number>`count(*)`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          gte(transactions.bookingDate, first.start),
          lt(transactions.bookingDate, last.end),
          isNull(transactions.transferGroupId),
        ),
      )
      .groupBy(month, transactions.currency),
  ]);
  const rates = await syncedHomeRates(
    rows.map((r) => r.currency),
    home,
  );
  const byMonth = new Map<string, { sums: CurrencySums[]; count: number }>();
  for (const r of rows) {
    const m = byMonth.get(r.month) ?? { sums: [], count: 0 };
    m.sums.push({
      currency: r.currency,
      inCents: Number(r.income) || 0,
      outCents: Number(r.expense) || 0,
    });
    m.count += Number(r.count) || 0;
    byMonth.set(r.month, m);
  }

  const out: MonthSummary[] = [];
  for (let offset = from; offset <= to; offset++) {
    const { label } = monthRange(offset, now);
    const m = byMonth.get(label);
    const totals = totalsInHome(m?.sums ?? [], rates, home);
    out.push({
      month: label,
      incomeCents: totals.inCents,
      expenseCents: 0 - totals.outCents,
      netCents: totals.netCents,
      txCount: m?.count ?? 0,
      currency: totals.currency,
      unconverted: totals.unconverted,
    });
  }
  return out;
}

export async function getMonthSummary(
  userId: number,
  offset = 0,
  at: ReadAt = {},
): Promise<MonthSummary> {
  const [summary] = await getMonthSummaries(userId, offset, offset, at);
  if (!summary) throw new Error("unreachable: one month requested");
  return summary;
}

/** How many budgets are set, whether or not their currency has a rate or their category spending. */
export async function countBudgets(userId: number): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(budgets)
    .where(and(eq(budgets.userId, userId), gt(budgets.monthlyCents, 0)));
  return Number(row?.count) || 0;
}

type CategorySpendRow = Omit<CategoryBreakdown, "unconverted" | "budgetMonthlyCents"> & {
  currency: string;
  budgetCents: number | null;
  budgetCurrency: string | null;
};

/** The currencies whose rates `topCategories` needs: the spending's and the budgets'. */
const currenciesOf = (rows: readonly CategorySpendRow[]) =>
  rows.flatMap((r) => (r.budgetCurrency ? [r.currency, r.budgetCurrency] : [r.currency]));

/**
 * Category spending kept per currency (one row per category and currency) →
 * one breakdown per category in `home`, highest spending first, at most
 * `limit`. A currency without a rate is left out and listed in `unconverted`.
 */
function topCategories(
  rows: readonly CategorySpendRow[],
  rates: Readonly<Record<string, number>>,
  home: string,
  limit: number,
): CategoryBreakdown[] {
  const byCategory = new Map<
    number,
    { row: CategorySpendRow; sums: CurrencySums[]; count: number }
  >();
  for (const r of rows) {
    const c = byCategory.get(r.categoryId) ?? { row: r, sums: [], count: 0 };
    c.sums.push({ currency: r.currency, inCents: 0, outCents: Number(r.spentCents) || 0 });
    c.count += Number(r.txCount) || 0;
    byCategory.set(r.categoryId, c);
  }
  const out: CategoryBreakdown[] = [];
  for (const { row, sums, count } of byCategory.values()) {
    const totals = totalsInHome(sums, rates, home);
    out.push({
      categoryId: row.categoryId,
      slug: row.slug,
      nameEs: row.nameEs,
      nameEn: row.nameEn,
      icon: row.icon,
      color: row.color,
      spentCents: totals.outCents,
      budgetMonthlyCents:
        row.budgetCents !== null && row.budgetCurrency !== null
          ? targetInHome(row.budgetCents, row.budgetCurrency, rates, home)
          : null,
      txCount: count,
      unconverted: totals.unconverted,
    });
  }
  return out
    .sort((a, b) => b.spentCents - a.spentCents || a.categoryId - b.categoryId)
    .slice(0, limit);
}

/** Per category and currency: what was spent and in how many transactions. */
const categorySpendColumns = {
  categoryId: categories.id,
  slug: categories.slug,
  nameEs: categories.nameEs,
  nameEn: categories.nameEn,
  icon: categories.icon,
  color: categories.color,
  budgetCents: budgets.monthlyCents,
  budgetCurrency: budgets.currency,
  currency: transactions.currency,
  spentCents: sql<number>`coalesce(sum(-${transactions.amountCents}), 0)`,
  txCount: sql<number>`count(${transactions.id})`,
};

/**
 * The month's top `limit` spending categories, each in the user's home
 * currency (expenses only, transfers excluded).
 */
export async function getTopCategoriesThisMonth(
  userId: number,
  limit = 6,
  offset = 0,
  at: ReadAt = {},
): Promise<CategoryBreakdown[]> {
  const { start, end } = monthRange(offset, at.now);
  const [home, rows] = await Promise.all([
    at.home ?? homeCurrencyOf(userId),
    db
      .select(categorySpendColumns)
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .leftJoin(budgets, and(eq(budgets.categoryId, categories.id), eq(budgets.userId, userId)))
      .where(
        and(
          eq(transactions.userId, userId),
          gte(transactions.bookingDate, start),
          lt(transactions.bookingDate, end),
          isNotNull(transactions.categoryId),
          lt(transactions.amountCents, 0),
          isNull(transactions.transferGroupId),
        ),
      )
      .groupBy(categories.id, transactions.currency),
  ]);
  const rates = await syncedHomeRates(currenciesOf(rows), home);
  return topCategories(rows, rates, home, limit);
}

/**
 * The top `limit` spending categories of each month at offsets `from`..`to`,
 * keyed by "YYYY-MM" — one grouped query instead of one per month. Same rules
 * as `getTopCategoriesThisMonth` (expenses only, transfers excluded, amounts
 * in the home currency).
 */
export async function getTopCategoriesByMonth(
  userId: number,
  from: number,
  to: number,
  limit = 6,
  at: ReadAt = {},
): Promise<Map<string, CategoryBreakdown[]>> {
  const now = at.now ?? new Date();
  const month = sql<string>`strftime('%Y-%m', ${transactions.bookingDate} / 1000, 'unixepoch')`;
  const [home, rows] = await Promise.all([
    at.home ?? homeCurrencyOf(userId),
    db
      .select({ month, ...categorySpendColumns })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .leftJoin(budgets, and(eq(budgets.categoryId, categories.id), eq(budgets.userId, userId)))
      .where(
        and(
          eq(transactions.userId, userId),
          gte(transactions.bookingDate, monthRange(from, now).start),
          lt(transactions.bookingDate, monthRange(to, now).end),
          lt(transactions.amountCents, 0),
          isNull(transactions.transferGroupId),
        ),
      )
      .groupBy(month, categories.id, transactions.currency),
  ]);
  const rates = await syncedHomeRates(currenciesOf(rows), home);
  const byMonth = new Map<string, CategorySpendRow[]>();
  for (let offset = from; offset <= to; offset++) byMonth.set(monthRange(offset, now).label, []);
  for (const { month: m, ...r } of rows) byMonth.get(m)?.push(r);
  const out = new Map<string, CategoryBreakdown[]>();
  for (const [m, list] of byMonth) out.set(m, topCategories(list, rates, home, limit));
  return out;
}

/**
 * SQL fragment that hides accounts which carry no balance AND no transactions —
 * a freshly-created shell with nothing in it. This is what filters the empty
 * "Imported Transactions" fallback out of the UI once the user has imported
 * to a real (IBAN-keyed) account instead. An account added by hand always
 * shows: the user made it, maybe empty on purpose, to fill it afterwards.
 */
export const accountIsVisible = sql`NOT (${accounts.isManual} = 0 AND ${accounts.balanceCents} = 0 AND NOT EXISTS (SELECT 1 FROM ${transactions} WHERE ${transactions.accountId} = ${accounts.id}))`;

/**
 * Net worth: every visible account's balance, each converted from its own
 * currency to the user's home currency at the latest ECB rate, then summed.
 */
export async function getAccountsTotal(userId: number, at: ReadAt = {}): Promise<AccountsTotal> {
  const [home, rows] = await Promise.all([
    at.home ?? homeCurrencyOf(userId),
    db
      .select({
        balance: accounts.balanceCents,
        currency: accounts.currency,
      })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), accountIsVisible)),
  ]);
  if (rows.length === 0) return { totalCents: 0, currency: home, accountCount: 0, unconverted: 0 };
  const currencies = rows.map((r) => r.currency);
  await ensureFxRates(currencies, home);
  const convert = await converter(currencies, home);
  let total = 0;
  let unconverted = 0;
  for (const r of rows) {
    const cents = convert(r.balance ?? 0, r.currency);
    if (cents === null) unconverted += 1;
    else total += cents;
  }
  return { totalCents: total, currency: home, accountCount: rows.length, unconverted };
}

export async function getNeedsReviewCount(userId: number): Promise<number> {
  const r = await db
    .select({ count: sql<number>`count(*)` })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.needsReview, true)));
  return Number(r[0]?.count) || 0;
}

export interface MonthFlowPoint {
  month: string; // "YYYY-MM"
  shortLabel: string; // "Apr" — pre-localized by caller
  incomeCents: number;
  expenseCents: number; // positive number (absolute value)
  netCents: number;
}

/** The flow chart's points from month summaries (oldest first). */
export function toFlow(summaries: readonly MonthSummary[], locale: "es" | "en"): MonthFlowPoint[] {
  const fmt = new Intl.DateTimeFormat(locale === "es" ? "es-ES" : "en-US", {
    month: "short",
    timeZone: "UTC",
  });
  return summaries.map((m) => {
    const expense = Math.abs(m.expenseCents);
    return {
      month: m.month,
      shortLabel: fmt.format(new Date(`${m.month}-01T00:00:00Z`)).replace(".", ""),
      incomeCents: m.incomeCents,
      expenseCents: expense,
      netCents: m.incomeCents - expense,
    };
  });
}

export interface AccountTile {
  id: number;
  institutionName: string;
  institutionLogoUrl: string | null;
  accountName: string;
  ibanLast4: string | null;
  balanceCents: number;
  currency: string;
}

export async function listAccountsWithInstitutions(userId: number): Promise<AccountTile[]> {
  const rows = await db
    .select({
      id: accounts.id,
      institutionName: institutions.name,
      institutionLogoUrl: institutions.logoUrl,
      accountName: accounts.name,
      ibanLast4: accounts.ibanLast4,
      balanceCents: accounts.balanceCents,
      currency: accounts.currency,
    })
    .from(accounts)
    .innerJoin(requisitions, eq(requisitions.id, accounts.requisitionId))
    .innerJoin(institutions, eq(institutions.id, requisitions.institutionId))
    .where(and(eq(accounts.userId, userId), accountIsVisible))
    .orderBy(desc(accounts.balanceCents));
  return rows;
}

type AccountKind = (typeof accounts.$inferSelect)["kind"];

export interface InstitutionGroup {
  /** The group's accounts converted to `totalCurrency` (home) and summed. */
  totalCents: number;
  totalCurrency: string;
  institutionName: string;
  institutionLogoUrl: string | null;
  requisitionId: number;
  provider: string;
  /** A linked bank (or the demo), accounts added by hand, or created by an import. */
  source: "bank" | "manual" | "imported";
  status: string;
  lastSyncedAt: Date | null;
  /** When the bank consent ends (the link stops syncing); null if unknown. See `knownConsentExpiry`. */
  expiresAt: Date | null;
  accounts: {
    id: number;
    name: string;
    ibanLast4: string | null;
    balanceCents: number;
    currency: string;
    kind: AccountKind;
    isManual: boolean;
    purpose: AccountPurpose | null;
    debtRateBps: number | null;
    debtMinPaymentCents: number | null;
    /** Yearly interest (AER) the account earns now, in basis points; null = none. */
    interestRateBps: number | null;
    /** The curated bank entry that rate came from; null when typed. */
    interestCatalogKey: string | null;
    /** It has, or had, a rate, so there is an interest overview to open. */
    hasInterestHistory: boolean;
  }[];
}

/** Return accounts grouped by institution, ordered by total balance descending. */
export async function listInstitutionGroups(userId: number): Promise<InstitutionGroup[]> {
  const homeP = homeCurrencyOf(userId);
  const ratesP = Promise.all([currentRates(userId), accountsWithRateHistory(userId)]);
  const rows = await db
    .select({
      accountId: accounts.id,
      accountName: accounts.name,
      ibanLast4: accounts.ibanLast4,
      balanceCents: accounts.balanceCents,
      currency: accounts.currency,
      kind: accounts.kind,
      isManual: accounts.isManual,
      purpose: accounts.purpose,
      debtRateBps: accounts.debtRateBps,
      debtMinPaymentCents: accounts.debtMinPaymentCents,
      lastSyncedAt: accounts.lastSyncedAt,
      requisitionId: requisitions.id,
      provider: requisitions.provider,
      status: requisitions.status,
      expiresAt: requisitions.expiresAt,
      institutionName: institutions.name,
      institutionLogoUrl: institutions.logoUrl,
      institutionCode: institutions.providerInstitutionId,
    })
    .from(accounts)
    .innerJoin(requisitions, eq(requisitions.id, accounts.requisitionId))
    .innerJoin(institutions, eq(institutions.id, requisitions.institutionId))
    .where(and(eq(accounts.userId, userId), accountIsVisible))
    .orderBy(desc(accounts.balanceCents));

  const [rates, withHistory] = await ratesP;
  const map = new Map<number, InstitutionGroup>();
  for (const r of rows) {
    let group = map.get(r.requisitionId);
    if (!group) {
      group = {
        totalCents: 0,
        totalCurrency: "",
        institutionName: r.institutionName,
        institutionLogoUrl: r.institutionLogoUrl,
        requisitionId: r.requisitionId,
        provider: r.provider,
        source:
          r.provider === "manual"
            ? "manual"
            : r.institutionCode === IMPORTED_INSTITUTION_GCID
              ? "imported"
              : "bank",
        status: r.status,
        lastSyncedAt: null,
        expiresAt: knownConsentExpiry(r.provider, r.expiresAt ?? null),
        accounts: [],
      };
      map.set(r.requisitionId, group);
    }
    group.accounts.push({
      id: r.accountId,
      name: r.accountName,
      ibanLast4: r.ibanLast4,
      balanceCents: r.balanceCents,
      currency: r.currency,
      kind: r.kind,
      isManual: r.isManual,
      purpose: r.purpose,
      debtRateBps: r.debtRateBps,
      debtMinPaymentCents: r.debtMinPaymentCents,
      interestRateBps: rates.get(r.accountId)?.rateBps ?? null,
      interestCatalogKey: rates.get(r.accountId)?.catalogKey ?? null,
      hasInterestHistory: withHistory.has(r.accountId),
    });
    // Track the most recent sync across all accounts in the group.
    if (r.lastSyncedAt) {
      if (!group.lastSyncedAt || r.lastSyncedAt > group.lastSyncedAt) {
        group.lastSyncedAt = r.lastSyncedAt;
      }
    }
  }

  // Group totals in the home currency (an account without a stored rate is
  // left out), then sort by them, highest first.
  const home = await homeP;
  const convert = await converter(
    rows.map((r) => r.currency),
    home,
  );
  const groups = Array.from(map.values());
  for (const g of groups) {
    g.totalCurrency = home;
    g.totalCents = g.accounts.reduce((s, a) => s + (convert(a.balanceCents, a.currency) ?? 0), 0);
  }
  return groups.sort((a, b) => b.totalCents - a.totalCents);
}
