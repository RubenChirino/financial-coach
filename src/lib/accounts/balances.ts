import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { type AccountPurpose, accounts, users } from "@/db/schema";
import { loadFxTable, syncFxRates } from "@/lib/investments/fx";

/**
 * Account balances in the user's home currency, at the latest stored rate.
 * Only `ensureFxRates` calls the network; everything else reads stored rates,
 * and a currency without one is left out and counted as `unconverted`.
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

function foreignOf(currencies: Iterable<string>, home: string): string[] {
  return [...new Set([...currencies].map((c) => c.toUpperCase()))].filter((c) => c !== home);
}

/** How long a page render waits for a rate sync before going on with stored rates. */
const SYNC_WAIT_MS = 4_000;

/**
 * Brings the stored ECB rates for these currencies up to date, so balances in
 * another currency can be added to the home-currency total. Best effort: it
 * never throws, and waits at most `waitMs` (the sync carries on and stores its
 * rates for the next read). A no-op when every currency is the home one.
 */
export async function ensureFxRates(
  currencies: Iterable<string>,
  home: string,
  waitMs = SYNC_WAIT_MS,
): Promise<void> {
  const foreign = foreignOf(currencies, home);
  if (foreign.length === 0) return;
  const sync = syncFxRates([home, ...foreign]).catch((err: unknown) => {
    console.warn("[fx] rate sync failed:", err instanceof Error ? err.message : err);
    return 0;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  await Promise.race([sync, wait]);
  clearTimeout(timer);
}

/** Converts each amount to the home currency; null where no rate is stored. */
export async function converter(
  currencies: Iterable<string>,
  home: string,
): Promise<(cents: number, currency: string) => number | null> {
  const rates = await homeRates(currencies, home);
  return (cents, currency) => {
    const ccy = currency.toUpperCase();
    if (ccy === home || cents === 0) return cents;
    const rate = rates[ccy];
    return rate === undefined ? null : Math.round(cents * rate);
  };
}

/**
 * The latest stored rate into `home` for each foreign currency, as plain
 * data a client component can use: units of `home` per unit. Currencies
 * without a stored rate are absent.
 */
export async function homeRates(
  currencies: Iterable<string>,
  home: string,
): Promise<Record<string, number>> {
  const foreign = foreignOf(currencies, home);
  if (foreign.length === 0) return {};
  const fx = await loadFxTable([home, ...foreign]);
  const today = new Date().toISOString().slice(0, 10);
  const rates: Record<string, number> = {};
  for (const ccy of foreign) {
    const rate = fx.rate(ccy, home, today);
    if (rate) rates[ccy] = rate.rate;
  }
  return rates;
}

/**
 * `homeRates` after a best-effort `ensureFxRates`: the rates that add these
 * currencies together in `home`, syncing them first when they are missing or
 * old. Currencies still without a rate are absent, as in `homeRates`.
 */
export async function syncedHomeRates(
  currencies: Iterable<string>,
  home: string,
): Promise<Record<string, number>> {
  const list = [...currencies];
  await ensureFxRates(list, home);
  return homeRates(list, home);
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
