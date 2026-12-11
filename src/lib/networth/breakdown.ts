/**
 * Pure net-worth helpers: no database, so they are tested directly and can
 * run in a client component.
 */

import type { AccountPurpose } from "@/db/schema";

export type AccountKind =
  | "bank"
  | "cash"
  | "investment"
  | "property"
  | "vehicle"
  | "loan"
  | "other";

/** One line of the net-worth breakdown, in the order the Home screen lists them. */
export type NetWorthLineKey =
  | "spending"
  | "emergency"
  | "savings"
  | "investmentAccounts"
  | "portfolio"
  | "property"
  | "vehicle"
  | "other"
  | "debts";

export const NET_WORTH_LINE_ORDER: readonly NetWorthLineKey[] = [
  "spending",
  "emergency",
  "savings",
  "investmentAccounts",
  "portfolio",
  "property",
  "vehicle",
  "other",
  "debts",
];

export interface NetWorthLine {
  key: NetWorthLineKey;
  /** In the home currency; debts are negative. */
  cents: number;
  /** The part of it that is money held: its overdrawn accounts left out. */
  heldCents: number;
  /** Accounts on this line (the portfolio counts as one). */
  count: number;
}

export interface NetWorthBreakdown {
  currency: string;
  totalCents: number;
  /** Every account with money in it. */
  assetsCents: number;
  /** Every account below zero, overdrafts too. Zero or negative. */
  debtsCents: number;
  /** Only lines with at least one account, in `NET_WORTH_LINE_ORDER`. */
  lines: NetWorthLine[];
  /** Accounts left out because their currency has no stored rate. */
  unconverted: number;
  /**
   * Both a manual investment account and the Investments ledger hold money:
   * they may be the same savings counted twice. Shown, never guessed away.
   */
  possibleDuplicate: boolean;
}

export interface BreakdownAccount {
  kind: AccountKind;
  purpose: AccountPurpose | null;
  /** Converted to the home currency; null when no rate is stored. */
  homeCents: number | null;
}

/** The line an account belongs on. */
export function lineFor(a: Pick<BreakdownAccount, "kind" | "purpose">): NetWorthLineKey {
  switch (a.kind) {
    case "bank":
    case "cash":
      return a.purpose ?? "spending";
    case "investment":
      return "investmentAccounts";
    case "loan":
      return "debts";
    case "property":
    case "vehicle":
    case "other":
      return a.kind;
  }
}

/**
 * Groups converted account balances into lines and adds the Investments
 * portfolio (its current value in the home currency, or null when the
 * feature is off or unpriced) as a line of its own.
 */
export function buildNetWorthBreakdown(input: {
  currency: string;
  accounts: readonly BreakdownAccount[];
  portfolioCents: number | null;
}): NetWorthBreakdown {
  const byKey = new Map<NetWorthLineKey, NetWorthLine>();
  let unconverted = 0;
  const add = (key: NetWorthLineKey, cents: number) => {
    const line = byKey.get(key) ?? { key, cents: 0, heldCents: 0, count: 0 };
    line.cents += cents;
    line.heldCents += Math.max(0, cents);
    line.count += 1;
    byKey.set(key, line);
  };
  for (const a of input.accounts) {
    if (a.homeCents === null) {
      unconverted += 1;
      continue;
    }
    add(lineFor(a), a.homeCents);
  }
  if (input.portfolioCents !== null) add("portfolio", input.portfolioCents);

  const lines = NET_WORTH_LINE_ORDER.flatMap((k) => byKey.get(k) ?? []);
  const totalCents = lines.reduce((sum, l) => sum + l.cents, 0);
  const assetsCents = lines.reduce((sum, l) => sum + l.heldCents, 0);
  const investmentAccounts = byKey.get("investmentAccounts");
  return {
    currency: input.currency,
    totalCents,
    assetsCents,
    debtsCents: totalCents - assetsCents,
    lines,
    unconverted,
    possibleDuplicate:
      investmentAccounts !== undefined &&
      investmentAccounts.cents !== 0 &&
      (input.portfolioCents ?? 0) !== 0,
  };
}

export interface DatedValue {
  /** UTC calendar day, "YYYY-MM-DD". */
  date: string;
  cents: number;
}

export interface UnifiedPoint {
  date: string;
  /** Accounts plus portfolio, in the home currency. */
  netCents: number;
  accountsCents: number;
  portfolioCents: number;
  /** False when a balance that day had no exchange rate and was left out. */
  complete: boolean;
}

/**
 * Adds a portfolio series to the accounts series, day by day. Each side keeps
 * its last value over days it has no point for (a portfolio priced on market
 * days only, say); before its first point a side counts as zero.
 */
export function mergeNetWorth(
  accounts: readonly (DatedValue & { complete: boolean })[],
  portfolio: readonly DatedValue[],
): UnifiedPoint[] {
  const days = [
    ...new Set([...accounts.map((p) => p.date), ...portfolio.map((p) => p.date)]),
  ].sort();
  const acc = new Map(accounts.map((p) => [p.date, p]));
  const port = new Map(portfolio.map((p) => [p.date, p.cents]));
  let lastAcc = 0;
  let lastComplete = true;
  let lastPort = 0;
  return days.map((date) => {
    const a = acc.get(date);
    if (a) {
      lastAcc = a.cents;
      lastComplete = a.complete;
    }
    lastPort = port.get(date) ?? lastPort;
    return {
      date,
      netCents: lastAcc + lastPort,
      accountsCents: lastAcc,
      portfolioCents: lastPort,
      complete: lastComplete,
    };
  });
}
