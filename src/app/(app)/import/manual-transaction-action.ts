"use server";

import { revalidatePath } from "next/cache";
import { expectBankCopies, findTransactionTarget } from "@/lib/accounts/targets";
import { getCurrentSession } from "@/lib/auth/session";
import { isCurrencyCode } from "@/lib/currency/iso";
import { ensureManualAccount } from "@/lib/import/ingest";
import { AccountChanged, ingestTransactions } from "@/lib/ingest/pipeline";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

export interface AddManualTransactionResult {
  ok: boolean;
  error?: string;
}

export interface ManualTransactionInput {
  submissionId: string;
  /** Null: the shared account of the transaction's currency. */
  accountId?: number | null;
  date: string; // ISO YYYY-MM-DD
  amountCents: number; // signed integer, in cents
  currency: string; // 3-letter ISO code
  merchant: string; // optional, empty string → stored as null
  description: string; // required
  categoryId: number | null;
}

/** The first thing wrong with an entry, as an error code; null when nothing is. */
function problemIn(input: ManualTransactionInput): string | null {
  if (!UUID.test(input.submissionId)) return "invalidSubmission";
  if (!DAY.test(input.date) || Number.isNaN(Date.parse(`${input.date}T12:00:00Z`))) {
    return "invalidDate";
  }
  if (!Number.isInteger(input.amountCents) || input.amountCents === 0) {
    return "invalidAmount";
  }
  if (!isCurrencyCode(input.currency)) return "invalidCurrency";
  if (!input.description.trim()) {
    return "missingDescription";
  }
  return null;
}

/**
 * Insert a single manually-entered transaction through the ingestion pipeline
 * into the account the user chose, or the shared "Imported Transactions" one of
 * its currency, and add it to that account's balance. An account linked to a
 * bank keeps the balance the bank gives.
 * A category the user picked is kept as a manual pick (confidence 100, which
 * the correction pass never overwrites); without one, rules and keywords run.
 *
 * `amountCents` must be signed: negative = expense, positive = income.
 *
 * `submissionId` is a UUID the form keeps while it retries the same entry: a
 * save that landed but whose answer was lost is then found, not added again.
 */
export async function addManualTransactionAction(
  input: ManualTransactionInput,
): Promise<AddManualTransactionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const invalid = problemIn(input);
  if (invalid) return { ok: false, error: invalid };

  const bookingDate = new Date(`${input.date}T12:00:00Z`);

  // A balance adds up rows of one currency only: the chosen account must be in
  // the transaction's, and without one each currency has its own.
  const chosen =
    input.accountId == null ? null : await findTransactionTarget(session.userId, input.accountId);
  if (input.accountId != null && !chosen) return { ok: false, error: "invalidAccount" };
  if (chosen && chosen.currency !== input.currency.toUpperCase()) {
    return { ok: false, error: "invalidCurrency" };
  }
  if (chosen?.bankName != null) await expectBankCopies(session.userId, chosen.id, bookingDate);
  const accountId =
    chosen?.id ??
    (
      await ensureManualAccount({
        userId: session.userId,
        encryptionKey: session.encryptionKey,
        currency: input.currency,
      })
    ).accountRowId;

  try {
    await ingestTransactions({
      userId: session.userId,
      source: "manual",
      accounts: [
        {
          accountId,
          balance: { mode: chosen?.bankKeepsBalance ? "keep" : "add" },
          // The user is adding it on purpose, whatever is already there.
          matchStored: false,
          // Edited since it was checked above: the row doesn't go in.
          expect: chosen ? { currency: chosen.currency } : undefined,
          rows: [
            {
              // "manual:" prefix + UUID makes it recognisable in debug queries.
              externalId: `manual:${input.submissionId.toLowerCase()}`,
              bookingDate,
              amountCents: input.amountCents,
              currency: input.currency.toUpperCase(),
              merchantName: input.merchant.trim() || null,
              rawDescription: input.description.trim(),
              categoryId: input.categoryId ?? null,
              confidence: input.categoryId != null ? 100 : null,
              needsReview: false,
            },
          ],
        },
      ],
    });
  } catch (err) {
    if (err instanceof AccountChanged) return { ok: false, error: "accountChanged" };
    throw err;
  }

  revalidatePath("/");
  revalidatePath("/banks");
  revalidatePath("/transactions");
  revalidatePath("/import");

  return { ok: true };
}
