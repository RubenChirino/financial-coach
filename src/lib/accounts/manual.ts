"use server";

import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import {
  ACCOUNT_PURPOSES,
  type AccountPurpose,
  accounts,
  institutions,
  requisitions,
  transactions,
} from "@/db/schema";
import { unlessRemoved } from "@/lib/auth/removed";
import { getCurrentSession } from "@/lib/auth/session";
import { encryptField, FIELD } from "@/lib/crypto";
import { isAccountCurrency } from "@/lib/currency/codes";
import { catalogEntry } from "@/lib/interest/catalog";
import { interestRateWrites, MAX_INTEREST_BPS, setInterestRate } from "@/lib/interest/rates";
import { ensureFxRates, homeCurrencyOf } from "./balances";
import { snapshotBalances } from "./history";
import { MANUAL_INSTITUTION_GCID, MANUAL_REFERENCE } from "./local-institutions";

export type ManualAccountKind = "cash" | "investment" | "property" | "vehicle" | "loan" | "other";
const MANUAL_KINDS: ManualAccountKind[] = [
  "cash",
  "investment",
  "property",
  "vehicle",
  "loan",
  "other",
];

export interface ManualAccountInput {
  name: string;
  kind: ManualAccountKind;
  /** Magnitude in cents as entered. Liabilities are stored negative; see below. */
  balanceCents: number;
  currency: string;
  /** Money accounts (bank, cash) only; null reads as day-to-day spending. */
  purpose?: AccountPurpose | null;
  /** Debts only: yearly interest in basis points; null when unknown. */
  debtRateBps?: number | null;
  /** Debts only: the minimum monthly payment in cents; null when none. */
  debtMinPaymentCents?: number | null;
  /** Money accounts only: yearly interest (AER) in basis points; null = none. */
  interestRateBps?: number | null;
  /** The curated bank entry the rate came from; null when typed. */
  interestCatalogKey?: string | null;
}

export interface ManualAccountResult {
  ok: boolean;
  error?: string;
  accountId?: number;
}

export interface ManualAccountRow {
  id: number;
  name: string;
  kind: string;
  balanceCents: number;
  currency: string;
  purpose: AccountPurpose | null;
  debtRateBps: number | null;
  debtMinPaymentCents: number | null;
  interestRateBps?: number | null;
  interestCatalogKey?: string | null;
}

/** Kinds that hold money and can have a purpose. */
const PURPOSE_KINDS: ReadonlySet<string> = new Set(["bank", "cash"]);
const MAX_RATE_BPS = 10_000;

/** The purpose and debt columns for an input, cleared where they don't apply. */
function extraColumns(input: ManualAccountInput) {
  const debt = input.kind === "loan";
  return {
    purpose: PURPOSE_KINDS.has(input.kind) ? (input.purpose ?? null) : null,
    debtRateBps: debt ? (input.debtRateBps ?? null) : null,
    debtMinPaymentCents: debt ? (input.debtMinPaymentCents ?? null) : null,
  };
}

/**
 * After saving an account in a foreign currency, fetch its rates so the
 * totals the page refreshes into already include it.
 */
async function syncRatesFor(userId: number, currency: string): Promise<void> {
  const home = await homeCurrencyOf(userId);
  await ensureFxRates([currency], home);
}

/** Liabilities reduce net worth, so they're persisted as a negative balance. */
function normalizeBalance(kind: ManualAccountKind, balanceCents: number): number {
  const n = Math.round(balanceCents);
  return kind === "loan" ? -Math.abs(n) : n;
}

function validate(input: ManualAccountInput): string | null {
  if (!input.name?.trim()) return "nameRequired";
  if (!MANUAL_KINDS.includes(input.kind)) return "invalidKind";
  if (!Number.isFinite(input.balanceCents)) return "invalidBalance";
  if (!input.currency?.trim() || !isAccountCurrency(input.currency.trim())) {
    return "invalidCurrency";
  }
  if (input.purpose != null && !ACCOUNT_PURPOSES.includes(input.purpose)) return "invalidPurpose";
  const rate = input.debtRateBps;
  if (rate != null && (!Number.isInteger(rate) || rate < 0 || rate > MAX_RATE_BPS)) {
    return "invalidRate";
  }
  const min = input.debtMinPaymentCents;
  if (min != null && (!Number.isInteger(min) || min < 0)) return "invalidMinPayment";
  const interest = input.interestRateBps;
  if (
    interest != null &&
    (!Number.isInteger(interest) || interest < 0 || interest > MAX_INTEREST_BPS)
  ) {
    return "invalidInterestRate";
  }
  if (input.interestCatalogKey != null && !catalogEntry(input.interestCatalogKey)) {
    return "invalidInterestBank";
  }
  return null;
}

/**
 * The interest to store for an input: none unless it holds money; the bank
 * entry only when it is in the account's currency (the currency may have
 * changed after the bank was picked), and with no rate there is no bank.
 */
function interestOf(input: ManualAccountInput): { rateBps: number | null; key: string | null } {
  if (!PURPOSE_KINDS.has(input.kind) || input.interestRateBps == null) {
    return { rateBps: null, key: null };
  }
  const entry = catalogEntry(input.interestCatalogKey);
  const sameCurrency = entry?.currency === input.currency.trim().toUpperCase();
  return { rateBps: input.interestRateBps, key: entry && sameCurrency ? entry.key : null };
}

/**
 * Idempotently ensure the synthetic "Manual" institution + per-user
 * `provider:"manual"` requisition exist, so manual accounts hang off a real
 * requisition row (accounts.requisitionId is NOT NULL) and every existing join
 * keeps working unchanged. Mirrors `ensureImportedAccount` in the import path.
 */
async function ensureManualRequisition(userId: number, encryptionKey: Buffer): Promise<number> {
  const existingInst = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.providerInstitutionId, MANUAL_INSTITUTION_GCID))
    .limit(1);
  const institutionId =
    existingInst[0]?.id ??
    (
      await db
        .insert(institutions)
        .values({
          providerInstitutionId: MANUAL_INSTITUTION_GCID,
          name: "Manual",
          logoUrl: null,
          country: "ES",
        })
        .returning({ id: institutions.id })
    )[0]?.id;
  if (!institutionId) throw new Error("failed to ensure manual institution");

  const existingReq = await db
    .select({ id: requisitions.id })
    .from(requisitions)
    .where(
      and(
        eq(requisitions.userId, userId),
        eq(requisitions.institutionId, institutionId),
        eq(requisitions.reference, MANUAL_REFERENCE),
      ),
    )
    .limit(1);
  const requisitionId =
    existingReq[0]?.id ??
    (
      await db
        .insert(requisitions)
        .values({
          userId,
          institutionId,
          provider: "manual",
          providerRequisitionId: encryptField(
            MANUAL_REFERENCE,
            encryptionKey,
            FIELD.requisitionRef,
          ),
          status: "linked",
          reference: MANUAL_REFERENCE,
          link: null,
          expiresAt: null,
        })
        .returning({ id: requisitions.id })
    )[0]?.id;
  if (!requisitionId) throw new Error("failed to ensure manual requisition");
  return requisitionId;
}

export async function createManualAccountAction(
  input: ManualAccountInput,
): Promise<ManualAccountResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  const invalid = validate(input);
  if (invalid) return { ok: false, error: invalid };

  return unlessRemoved(async () => {
    const requisitionId = await ensureManualRequisition(session.userId, session.encryptionKey);
    // Unique to this account, so the rate can find it inside the same batch.
    const providerAccountId = encryptField(
      `manual-${randomUUID()}`,
      session.encryptionKey,
      FIELD.accountRef,
    );
    const interest = interestOf(input);
    // One batch: a failed rate leaves no account behind for a retry to duplicate.
    const [inserted] = await db.batch([
      db
        .insert(accounts)
        .values({
          userId: session.userId,
          requisitionId,
          providerAccountId,
          name: input.name.trim().slice(0, 80),
          kind: input.kind,
          isManual: true,
          balanceCents: normalizeBalance(input.kind, input.balanceCents),
          currency: input.currency.trim().toUpperCase(),
          ...extraColumns(input),
        })
        .returning({ id: accounts.id }),
      ...interestRateWrites(
        session.userId,
        eq(accounts.providerAccountId, providerAccountId),
        interest.rateBps,
        interest.key,
      ),
    ]);
    const accountId = inserted[0]?.id;

    await syncRatesFor(session.userId, input.currency);
    await snapshotBalances(session.userId).catch(() => 0);
    revalidatePath("/");
    revalidatePath("/banks");
    return { ok: true, accountId };
  });
}

export async function updateManualAccountAction(
  accountId: number,
  input: ManualAccountInput,
): Promise<ManualAccountResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  const invalid = validate(input);
  if (invalid) return { ok: false, error: invalid };

  // Its balance adds up its transactions, which stay in their currency.
  const currency = input.currency.trim().toUpperCase();
  const [other] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(transactions.userId, session.userId),
        eq(transactions.accountId, accountId),
        ne(sql`upper(${accounts.currency})`, currency),
      ),
    )
    .limit(1);
  if (other) return { ok: false, error: "currencyInUse" };

  const interest = interestOf(input);
  const isManualAccount = sql`${accounts.id} = ${accountId} and ${accounts.isManual} = 1`;
  // The same rule as above, in the write itself: a transaction added after
  // that check (a file, a typed entry) keeps the currency from changing.
  const currencyFree = sql`(upper(${accounts.currency}) = ${currency} or not exists (
    select 1 from ${transactions} where ${transactions.accountId} = ${accounts.id}))`;
  // One batch: the kind and the rate that goes with it change together or not at all.
  const [updated] = await db.batch([
    db
      .update(accounts)
      .set({
        name: input.name.trim().slice(0, 80),
        kind: input.kind,
        balanceCents: normalizeBalance(input.kind, input.balanceCents),
        currency,
        ...extraColumns(input),
      })
      .where(and(isManualAccount, eq(accounts.userId, session.userId), currencyFree))
      .returning({ id: accounts.id }),
    ...interestRateWrites(
      session.userId,
      sql`${isManualAccount} and ${currencyFree}`,
      interest.rateBps,
      interest.key,
    ),
  ]);
  if (updated.length === 0) {
    const [mine] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(isManualAccount, eq(accounts.userId, session.userId)));
    return { ok: false, error: mine ? "currencyInUse" : "invalidAccount" };
  }

  await syncRatesFor(session.userId, input.currency);
  await snapshotBalances(session.userId).catch(() => 0);
  revalidatePath("/");
  revalidatePath("/banks");
  return { ok: true, accountId };
}

/**
 * Sets what a money account is for. Works for bank-linked accounts too, since
 * a linked savings account can be the emergency fund. Only the owner's own
 * bank or cash accounts change.
 */
export async function setAccountPurposeAction(
  accountId: number,
  purpose: AccountPurpose | null,
): Promise<ManualAccountResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  if (!Number.isInteger(accountId)) return { ok: false, error: "invalidAccount" };
  if (purpose !== null && !ACCOUNT_PURPOSES.includes(purpose)) {
    return { ok: false, error: "invalidPurpose" };
  }
  const updated = await db
    .update(accounts)
    .set({ purpose })
    .where(
      and(
        eq(accounts.id, accountId),
        eq(accounts.userId, session.userId),
        inArray(accounts.kind, ["bank", "cash"]),
      ),
    )
    .returning({ id: accounts.id });
  if (updated.length === 0) return { ok: false, error: "invalidAccount" };
  revalidatePath("/");
  revalidatePath("/banks");
  return { ok: true, accountId };
}

/**
 * Sets the yearly interest a bank or cash account earns from today, from a
 * picked bank (`catalogKey`, which must be in the account's currency) or a
 * typed rate; a null rate clears it. Works for bank-linked accounts too.
 */
export async function setAccountInterestAction(
  accountId: number,
  input: { rateBps: number | null; catalogKey: string | null },
): Promise<ManualAccountResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  if (!Number.isInteger(accountId)) return { ok: false, error: "invalidAccount" };
  const { rateBps } = input;
  if (
    rateBps !== null &&
    (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > MAX_INTEREST_BPS)
  ) {
    return { ok: false, error: "invalidInterestRate" };
  }
  const entry = catalogEntry(input.catalogKey);
  if (input.catalogKey != null && !entry) return { ok: false, error: "invalidInterestBank" };
  const [account] = await db
    .select({ currency: accounts.currency })
    .from(accounts)
    .where(
      and(
        eq(accounts.id, accountId),
        eq(accounts.userId, session.userId),
        inArray(accounts.kind, ["bank", "cash"]),
      ),
    )
    .limit(1);
  if (!account) return { ok: false, error: "invalidAccount" };
  if (entry && entry.currency !== account.currency.toUpperCase()) {
    return { ok: false, error: "invalidInterestBank" };
  }
  const ok = await setInterestRate(session.userId, accountId, rateBps, entry?.key ?? null);
  if (!ok) return { ok: false, error: "invalidAccount" };
  // Earnings are counted from the first day with a recorded balance: record today's.
  await snapshotBalances(session.userId).catch(() => 0);
  revalidatePath("/");
  revalidatePath("/banks");
  return { ok: true, accountId };
}
