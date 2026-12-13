"use server";

import { revalidatePath } from "next/cache";
import { unlessRemoved } from "@/lib/auth/removed";
import { getCurrentSession } from "@/lib/auth/session";
import { isCurrencyCode } from "@/lib/currency/iso";
import { ensureManualAccount } from "@/lib/import/ingest";
import { ingestTransactions } from "@/lib/ingest/pipeline";

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

export interface AddManualTransactionResult {
  ok: boolean;
  error?: string;
}

/**
 * Insert a single manually-entered transaction into the "Imported Transactions"
 * account through the ingestion pipeline, and add it to the account's balance.
 * A category the user picked is kept as a manual pick (confidence 100, which
 * the correction pass never overwrites); without one, rules and keywords run.
 *
 * `amountCents` must be signed: negative = expense, positive = income.
 *
 * `submissionId` is a UUID the form keeps while it retries the same entry: a
 * save that landed but whose answer was lost is then found, not added again.
 */
export async function addManualTransactionAction(input: {
  submissionId: string;
  date: string; // ISO YYYY-MM-DD
  amountCents: number; // signed integer, in cents
  currency: string; // 3-letter ISO code
  merchant: string; // optional, empty string → stored as null
  description: string; // required
  categoryId: number | null;
}): Promise<AddManualTransactionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  if (!UUID.test(input.submissionId)) return { ok: false, error: "invalidSubmission" };
  if (!input.date || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    return { ok: false, error: "invalidDate" };
  }
  if (!Number.isInteger(input.amountCents) || input.amountCents === 0) {
    return { ok: false, error: "invalidAmount" };
  }
  if (!isCurrencyCode(input.currency)) return { ok: false, error: "invalidCurrency" };
  if (!input.description.trim()) {
    return { ok: false, error: "missingDescription" };
  }

  return unlessRemoved(async () => {
    // Its own currency's account: a balance adds up rows of one currency only.
    const { accountRowId } = await ensureManualAccount({
      userId: session.userId,
      encryptionKey: session.encryptionKey,
      keySalt: session.keySalt,
      currency: input.currency,
    });

    const bookingDate = new Date(`${input.date}T12:00:00Z`);

    await ingestTransactions({
      userId: session.userId,
      source: "manual",
      accounts: [
        {
          accountId: accountRowId,
          balance: { mode: "add" },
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

    revalidatePath("/");
    revalidatePath("/transactions");
    revalidatePath("/import");

    return { ok: true };
  });
}
