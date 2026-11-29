import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { type AccountPurpose, accounts, users } from "@/db/schema";
import { loadFxTable } from "@/lib/investments/fx";

/**
 * Account balances in the user's home currency, at the latest stored rate.
 * Nothing here calls the network: a currency without a stored rate is left
 * out and counted as `unconverted`.
 */

/** Account kinds that hold spendable money. */
export const MONEY_KINDS = ["bank", "cash"] as const;

export async function homeCurrencyOf(userId: number): Promise<string> {
  const [row] = await db
    .select({ currency: users.currency })
    .from(users)
    .where(eq(users.id, userId));
  return (row?.currency ?? "EUR").toUpperCase();
}

/** Converts each amount to the home currency; null where no rate is stored. */
export async function converter(
  currencies: Iterable<string>,
  home: string,
): Promise<(cents: number, currency: string) => number | null> {
  const foreign = [...new Set([...currencies].map((c) => c.toUpperCase()))].filter(
    (c) => c !== home,
  );
  const fx = foreign.length > 0 ? await loadFxTable([home, ...foreign]) : null;
  const today = new Date().toISOString().slice(0, 10);
  return (cents, currency) => {
    const ccy = currency.toUpperCase();
    if (ccy === home || cents === 0) return cents;
    const rate = fx?.rate(ccy, home, today);
    return rate ? Math.round(cents * rate.rate) : null;
  };
}

export interface MoneyByPurpose {
  home: string;
  /** Bank and cash accounts, by what the money is for. Unset reads as spending. */
  byPurpose: Record<AccountPurpose, number>;
  totalCents: number;
  accounts: number;
  unconverted: number;
  currencies: string[];
}

export async function getMoneyByPurpose(userId: number, home?: string): Promise<MoneyByPurpose> {
  const homeCcy = home ?? (await homeCurrencyOf(userId));
  const rows = await db
    .select({
      balanceCents: accounts.balanceCents,
      currency: accounts.currency,
      purpose: accounts.purpose,
    })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), inArray(accounts.kind, [...MONEY_KINDS])));
  const convert = await converter(
    rows.map((r) => r.currency),
    homeCcy,
  );
  const byPurpose: Record<AccountPurpose, number> = { spending: 0, emergency: 0, savings: 0 };
  let unconverted = 0;
  for (const r of rows) {
    const cents = convert(r.balanceCents, r.currency);
    if (cents === null) {
      unconverted += 1;
      continue;
    }
    byPurpose[r.purpose ?? "spending"] += cents;
  }
  return {
    home: homeCcy,
    byPurpose,
    totalCents: byPurpose.spending + byPurpose.emergency + byPurpose.savings,
    accounts: rows.length,
    unconverted,
    currencies: [...new Set(rows.map((r) => r.currency.toUpperCase()))],
  };
}
