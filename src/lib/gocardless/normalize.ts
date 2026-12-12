import type { AccountBalance, GoCardlessTransaction } from "./types";

/**
 * Convert GoCardless amount strings (e.g. "-12.34") to integer cents.
 * Uses string-based parsing to avoid floating-point rounding at the
 * sub-cent level.
 */
export function toCents(amount: string): number {
  const trimmed = amount.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`invalid amount: ${amount}`);
  }
  const negative = trimmed.startsWith("-");
  const abs = negative ? trimmed.slice(1) : trimmed;
  const [intPart = "0", fracPart = ""] = abs.split(".");
  const frac = `${fracPart}00`.slice(0, 2);
  const cents = Number.parseInt(intPart, 10) * 100 + Number.parseInt(frac || "0", 10);
  return negative ? -cents : cents;
}

export interface NormalizedTransaction {
  externalId: string;
  /** True when the bank sent no transaction id and `externalId` is a content hash. */
  externalIdDerived: boolean;
  bookingDate: Date;
  valueDate: Date | null;
  amountCents: number;
  currency: string;
  merchantName: string | null;
  rawDescription: string;
}

/**
 * Normalize a GoCardless transaction into the shape our schema expects.
 *
 * - `externalId` prefers `transactionId`, falls back to `internalTransactionId`,
 *   then to a deterministic hash of the fields (date + amount + description).
 * - For outflows we prefer the `creditorName` (who we paid); for inflows we
 *   prefer the `debtorName` (who paid us).
 * - `rawDescription` is built from the remittance-information fields; it's the
 *   only place raw text lives. It is shown to the user, and reaches a model
 *   prompt only through `redact()` (the `Redacted` type enforces it).
 *
 * Returns `null` if the transaction lacks a booking date or amount — those
 * are unusable for our accounting model.
 */
export function normalizeTransaction(
  tx: GoCardlessTransaction,
  accountHint: string,
): NormalizedTransaction | null {
  if (!tx.bookingDate || !tx.transactionAmount?.amount) return null;

  const amountCents = toCents(tx.transactionAmount.amount);
  const currency = tx.transactionAmount.currency || "EUR";

  const remittance =
    tx.remittanceInformationUnstructured ??
    tx.remittanceInformationUnstructuredArray?.join(" — ") ??
    "";

  const merchantName =
    amountCents < 0 ? (tx.creditorName ?? null) : amountCents > 0 ? (tx.debtorName ?? null) : null;

  const rawDescription =
    [merchantName, remittance].filter(Boolean).join(" · ") ||
    tx.bankTransactionCode ||
    tx.proprietaryBankTransactionCode ||
    "(no description)";

  const providerId = tx.transactionId ?? tx.internalTransactionId;
  const externalId =
    providerId ??
    `${accountHint}:${tx.bookingDate}:${tx.transactionAmount.amount}:${rawDescription.slice(0, 32)}`;

  return {
    externalId,
    externalIdDerived: providerId == null,
    bookingDate: new Date(`${tx.bookingDate}T00:00:00Z`),
    valueDate: tx.valueDate ? new Date(`${tx.valueDate}T00:00:00Z`) : null,
    amountCents,
    currency,
    merchantName,
    rawDescription,
  };
}

/**
 * Extract the most authoritative balance from a GoCardless balance list.
 * Prefers (in order): closingBooked → expected → interimBooked → authorised.
 */
export function pickPrimaryBalance<T extends { balanceType: string }>(balances: T[]): T | null {
  const order = ["closingBooked", "expected", "interimBooked", "authorised"];
  for (const t of order) {
    const found = balances.find((b) => b.balanceType === t);
    if (found) return found;
  }
  return balances[0] ?? null;
}

/**
 * The balance that goes with `rows`, an account's booked transactions fetched
 * from `since` on: what it holds once they are all in. Only a balance in the
 * account's currency counts; null when there is none to trust.
 *
 * `interimBooked` is that figure as of now. `closingBooked` is the one at the
 * end of a past period, its `referenceDate`: what was booked after it is added,
 * and one from before `since` is no use, as some of what followed is missing.
 * The other kinds (with pending payments, say) are a last resort.
 */
export function syncedBalanceCents(
  balances: readonly AccountBalance[],
  currency: string,
  { rows, since }: { rows: readonly NormalizedTransaction[]; since: Date },
): number | null {
  const ccy = currency.toUpperCase();
  const own = balances.filter((b) => b.balanceAmount.currency.toUpperCase() === ccy);
  const interim = own.find((b) => b.balanceType === "interimBooked");
  if (interim) return toCents(interim.balanceAmount.amount);

  const sinceDay = since.toISOString().slice(0, 10);
  const day = (b: AccountBalance) => b.referenceDate?.slice(0, 10);
  const usable = own
    .filter((b) => b.balanceType !== "closingBooked" || (day(b) ?? sinceDay) >= sinceDay)
    .sort((a, b) => (day(b) ?? "").localeCompare(day(a) ?? ""));
  const picked = pickPrimaryBalance(usable);
  if (!picked) return null;
  const cents = toCents(picked.balanceAmount.amount);
  const closed = picked.balanceType === "closingBooked" ? day(picked) : undefined;
  if (!closed) return cents;
  return rows.reduce(
    (sum, r) =>
      r.currency.toUpperCase() === ccy && r.bookingDate.toISOString().slice(0, 10) > closed
        ? sum + r.amountCents
        : sum,
    cents,
  );
}

/**
 * Whether a balance includes a transaction that isn't in `booked`, the ones
 * fetched before it: one booked between the two requests. Only for a bank that
 * names the balance's last transaction and the transactions the same way. That
 * one is the newest, so with any fetched it must be among them; with none, it
 * is just older than they reach.
 */
export function hasUnfetchedTransaction(
  balances: readonly AccountBalance[],
  booked: readonly GoCardlessTransaction[],
): boolean {
  const references = new Set(booked.flatMap((t) => (t.entryReference ? [t.entryReference] : [])));
  const last = balances.find((b) => b.balanceType === "interimBooked")?.lastCommittedTransaction;
  return last !== undefined && references.size > 0 && !references.has(last);
}
