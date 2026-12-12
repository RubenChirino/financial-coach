import type { AccountSeries } from "@/lib/accounts/account-series";
import { seriesChange } from "@/lib/accounts/series";
import type { InstitutionGroup } from "@/lib/dashboard/summary";
import { lineFor, type NetWorthLine, type NetWorthLineKey } from "@/lib/networth/breakdown";

export type AccountGroupKey =
  | "spending"
  | "emergency"
  | "savings"
  | "investments"
  | "property"
  | "debts";

/** In the order Home shows them. */
export const ACCOUNT_GROUPS: readonly { key: AccountGroupKey; lines: NetWorthLineKey[] }[] = [
  { key: "spending", lines: ["spending"] },
  { key: "emergency", lines: ["emergency"] },
  { key: "savings", lines: ["savings"] },
  { key: "investments", lines: ["investmentAccounts", "portfolio"] },
  { key: "property", lines: ["property", "vehicle", "other"] },
  { key: "debts", lines: ["debts"] },
];

const TREND_DAYS = 30;

export interface AccountRow {
  id: number;
  name: string;
  institutionName: string;
  institutionLogoUrl: string | null;
  ibanLast4: string | null;
  isManual: boolean;
  /** Created by importing a file: no bank behind it either. */
  isImported: boolean;
  /** In the account's own currency. */
  balanceCents: number;
  currency: string;
  /** What it adds to the group's total, in the home currency; null without a rate. */
  homeCents: number | null;
  /** The last 30 days; null when the records don't go back that far or can't say. */
  trend: { values: number[]; changePct: number | null } | null;
}

export interface AccountGroup {
  key: AccountGroupKey;
  /** In the home currency; null when none of its accounts could be converted. */
  totalCents: number | null;
  /** Accounts with no exchange rate, left out of `totalCents`. */
  unconverted: number;
  rows: AccountRow[];
  /** The Investments portfolio is part of this group. */
  hasPortfolio: boolean;
}

/** An account's last 30 days, or null when its records can't say. */
export function trendOf(series: AccountSeries | undefined): AccountRow["trend"] {
  if (!series || series.mixedCurrency) return null;
  const points = series.points.slice(-(TREND_DAYS + 1));
  const first = points[0];
  const last = points[points.length - 1];
  // Days before the first record only repeat it: part of the month would be made up.
  if (!first || !last || first === last || series.knownFrom > first.date) return null;
  return {
    values: points.map((p) => p.balanceCents),
    changePct: seriesChange(points, TREND_DAYS)?.pct ?? null,
  };
}

/**
 * The accounts as Home's group cards: day-to-day money, emergency fund,
 * savings, investments, property and other, debts. Group totals come from the
 * net-worth breakdown, so the cards always add up to the hero figure.
 */
export function accountGroups(input: {
  institutions: readonly InstitutionGroup[];
  lines: readonly NetWorthLine[];
  series: ReadonlyMap<number, AccountSeries>;
  /** The breakdown's own converted balances, so each group's rows add up to its total. */
  homeCents: ReadonlyMap<number, number | null>;
}): AccountGroup[] {
  const byLine = new Map<NetWorthLineKey, AccountRow[]>();
  for (const inst of input.institutions) {
    for (const a of inst.accounts) {
      const rows = byLine.get(lineFor(a)) ?? [];
      rows.push({
        id: a.id,
        name: a.name,
        institutionName: inst.institutionName,
        institutionLogoUrl: inst.institutionLogoUrl,
        ibanLast4: a.ibanLast4,
        isManual: a.isManual,
        isImported: inst.source === "imported",
        balanceCents: a.balanceCents,
        currency: a.currency,
        homeCents: input.homeCents.get(a.id) ?? null,
        trend: trendOf(input.series.get(a.id)),
      });
      byLine.set(lineFor(a), rows);
    }
  }
  return ACCOUNT_GROUPS.flatMap(({ key, lines }) => {
    const rows = lines.flatMap((l) => byLine.get(l) ?? []);
    const totals = input.lines.filter((l) => lines.includes(l.key));
    const hasPortfolio = totals.some((l) => l.key === "portfolio");
    if (rows.length === 0 && !hasPortfolio) return [];
    return [
      {
        key,
        totalCents: totals.length > 0 ? totals.reduce((s, l) => s + l.cents, 0) : null,
        unconverted: rows.filter((r) => r.homeCents === null).length,
        rows,
        hasPortfolio,
      },
    ];
  });
}
