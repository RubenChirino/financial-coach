import "server-only";

import { and, desc, eq, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, categories, goals, transactions } from "@/db/schema";
import { investEnabled } from "@/lib/investments/config";
import { loadLedger, toLedgerTxns } from "@/lib/investments/ledger";
import { buildLots } from "@/lib/investments/lots";
import { transactionsHref } from "@/lib/transactions/filters";
import { searchPattern } from "@/lib/transactions/search-match";
import { rankMatches } from "./match";

/** One thing of the user's that ⌘K found. */
export interface FoundItem {
  id: string;
  label: string;
  /** A second line: a date, an account, a symbol. */
  hint?: string;
  href: string;
  /** Shown blurred when privacy is on. */
  amount?: { cents: number; currency: string };
}

export interface CommandResults {
  transactions: FoundItem[];
  holdings: FoundItem[];
  accounts: FoundItem[];
  goals: FoundItem[];
  categories: FoundItem[];
}

export const RESULT_LIMITS = {
  transactions: 6,
  holdings: 5,
  accounts: 4,
  goals: 4,
  categories: 4,
} as const;

/** Rows read before ranking, for the small lists matched in code. */
const SCAN = 200;

/**
 * What `userId` has that matches `query`: recent transactions by merchant or
 * description (matched in SQL as the list's search is), and holdings,
 * accounts, goals and categories by name. Every query is scoped to the user.
 * Nothing here is stored.
 */
export async function searchCommands(
  userId: number,
  query: string,
  language: "es" | "en",
): Promise<CommandResults> {
  const pattern = searchPattern(query);
  if (!pattern) return { transactions: [], holdings: [], accounts: [], goals: [], categories: [] };

  const [txRows, accountRows, goalRows, categoryRows, holdings] = await Promise.all([
    db
      .select({
        id: transactions.id,
        merchant: transactions.merchantName,
        description: transactions.rawDescription,
        bookingDate: transactions.bookingDate,
        amountCents: transactions.amountCents,
        currency: transactions.currency,
        accountId: transactions.accountId,
        accountName: accounts.name,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(
        and(
          eq(transactions.userId, userId),
          or(
            sql`lower(${transactions.merchantName}) GLOB ${pattern.glob}`,
            sql`lower(${transactions.rawDescription}) GLOB ${pattern.glob}`,
          ),
        ),
      )
      .orderBy(desc(transactions.bookingDate), desc(transactions.id))
      .limit(RESULT_LIMITS.transactions),
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        balanceCents: accounts.balanceCents,
        currency: accounts.currency,
      })
      .from(accounts)
      // All of them: the match runs in code (accent-insensitive), so a limit
      // here could drop the very one asked for.
      .where(eq(accounts.userId, userId)),
    db
      .select({
        id: goals.id,
        title: goals.title,
        savedCents: goals.savedCents,
        targetCents: goals.targetCents,
      })
      .from(goals)
      .where(eq(goals.userId, userId)),
    db
      .select({ id: categories.id, nameEs: categories.nameEs, nameEn: categories.nameEn })
      .from(categories)
      .limit(SCAN),
    // Investments failing (a missing migration, a bad row) leaves the rest.
    investEnabled() ? openHoldings(userId).catch(() => []) : Promise.resolve([]),
  ]);

  return {
    transactions: txRows.map((t) => {
      const day = t.bookingDate.toISOString().slice(0, 10);
      return {
        id: `tx:${t.id}`,
        label: t.merchant || t.description || "—",
        hint: `${day} · ${t.accountName}`,
        // The day in that account: the row is in view, the search text stays off the URL.
        href: transactionsHref({ dates: [day], accountId: t.accountId }),
        amount: { cents: t.amountCents, currency: t.currency },
      };
    }),
    holdings: rankMatches(query, holdings, (h) => [h.name, ...h.symbols])
      .slice(0, RESULT_LIMITS.holdings)
      .map((h) => ({
        id: `holding:${h.key}`,
        label: h.name,
        hint: h.symbol,
        href: `/investments?tab=portfolio&holding=${encodeURIComponent(h.key)}`,
      })),
    accounts: rankMatches(query, accountRows, (a) => [a.name])
      .slice(0, RESULT_LIMITS.accounts)
      .map((a) => ({
        id: `account:${a.id}`,
        label: a.name,
        href: transactionsHref({ accountId: a.id }),
        amount: { cents: a.balanceCents, currency: a.currency },
      })),
    goals: rankMatches(query, goalRows, (g) => [g.title])
      .slice(0, RESULT_LIMITS.goals)
      .map((g) => ({
        id: `goal:${g.id}`,
        label: g.title,
        href: `/goals#goal-${g.id}`,
      })),
    categories: rankMatches(query, categoryRows, (c) =>
      language === "es" ? [c.nameEs, c.nameEn] : [c.nameEn, c.nameEs],
    )
      .slice(0, RESULT_LIMITS.categories)
      .map((c) => ({
        id: `category:${c.id}`,
        label: language === "es" ? c.nameEs : c.nameEn,
        href: `/categories?id=${c.id}`,
      })),
  };
}

/**
 * The holdings the user has open, by the key the holding sheet opens. Named
 * and labelled as the portfolio shows them, by the listing with the most open
 * units; found by any of their open listings' symbols.
 */
async function openHoldings(
  userId: number,
): Promise<{ key: string; name: string; symbol: string; symbols: string[] }[]> {
  const ledger = await loadLedger(userId);
  const { open } = buildLots(toLedgerTxns(ledger));
  const unitsByKey = new Map<string, Map<number, number>>();
  for (const lot of open) {
    const key = `${lot.securityId}:${lot.ownership}`;
    const byListing = unitsByKey.get(key) ?? new Map<number, number>();
    byListing.set(lot.listingId, (byListing.get(lot.listingId) ?? 0) + lot.unitsE8);
    unitsByKey.set(key, byListing);
  }
  return [...unitsByKey].flatMap(([key, byListing]) => {
    const listings = [...byListing]
      .sort((a, b) => b[1] - a[1])
      .flatMap(([id]) => ledger.listings.get(id) ?? []);
    const primary = listings[0];
    if (!primary) return [];
    const symbols = [...new Set(listings.map((l) => l.symbol))];
    return [{ key, name: primary.name, symbol: primary.symbol, symbols }];
  });
}
