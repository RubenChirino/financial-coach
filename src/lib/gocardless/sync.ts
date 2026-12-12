import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, requisitions } from "@/db/schema";
import { type LinkResult, linkProviderAccounts, normalizeAccountNumber } from "@/lib/accounts/link";
import { syncedThrough } from "@/lib/accounts/linked";
import { decryptField, encryptField, FIELD } from "@/lib/crypto";
import { upsertInstitution as upsertInstitutionRow } from "@/lib/ingest/institutions";
import { type AccountIngest, ingestTransactions, syncWindowStart } from "@/lib/ingest/pipeline";
import type { GoCardlessClient } from "./client";
import {
  hasUnfetchedTransaction,
  type NormalizedTransaction,
  normalizeTransaction,
  pickPrimaryBalance,
  syncedBalanceCents,
  toCents,
} from "./normalize";
import type { Institution, Requisition } from "./types";

const MAX_HISTORY_DAYS = 730;

function statusFromApi(
  status: Requisition["status"],
): "created" | "linked" | "expired" | "suspended" | "revoked" {
  switch (status) {
    case "LN":
      return "linked";
    case "EX":
      return "expired";
    case "SU":
      return "suspended";
    case "RJ":
      return "revoked";
    default:
      return "created";
  }
}

export async function upsertInstitution(inst: Institution): Promise<number> {
  return upsertInstitutionRow({
    providerInstitutionId: inst.id,
    name: inst.name,
    logoUrl: inst.logo,
    country: inst.countries[0] ?? "ES",
  });
}

export async function createRequisition(
  client: GoCardlessClient,
  opts: {
    userId: number;
    institution: Institution;
    redirectUrl: string;
    reference: string;
    encryptionKey: Buffer;
    language: "ES" | "EN";
  },
): Promise<{ requisitionRowId: number; link: string; providerRequisitionId: string }> {
  const institutionRowId = await upsertInstitution(opts.institution);

  const req = await client.createRequisition({
    redirect: opts.redirectUrl,
    institution_id: opts.institution.id,
    reference: opts.reference,
    user_language: opts.language,
  });

  const encryptedId = encryptField(req.id, opts.encryptionKey, FIELD.requisitionRef);
  const expiresAt = new Date(Date.now() + MAX_HISTORY_DAYS * 24 * 60 * 60 * 1000);

  const inserted = await db
    .insert(requisitions)
    .values({
      userId: opts.userId,
      institutionId: institutionRowId,
      providerRequisitionId: encryptedId,
      status: statusFromApi(req.status),
      reference: opts.reference,
      link: req.link,
      expiresAt,
    })
    .returning({ id: requisitions.id });

  const requisitionRowId = inserted[0]?.id;
  if (!requisitionRowId) throw new Error("failed to insert requisition");
  return { requisitionRowId, link: req.link, providerRequisitionId: req.id };
}

/**
 * After the user finishes consent at their bank, GoCardless lists the
 * approved account ids on the requisition. Each one is linked through
 * `linkProviderAccounts`: a new account, an existing account continued
 * (re-link), or a question for the user. Safe to call again for the same
 * requisition (the callback page can be reloaded).
 */
export async function linkRequisitionAccounts(
  client: GoCardlessClient,
  opts: {
    userId: number;
    requisitionRowId: number;
    providerRequisitionId: string;
    encryptionKey: Buffer;
  },
): Promise<LinkResult> {
  const req = await client.getRequisition(opts.providerRequisitionId);
  const status = statusFromApi(req.status);

  await db
    .update(requisitions)
    .set({ status })
    .where(and(eq(requisitions.userId, opts.userId), eq(requisitions.id, opts.requisitionRowId)));

  if (status !== "linked") return { accountIds: [], created: 0, adopted: 0, pendingChoices: 0 };

  return linkProviderAccounts({
    userId: opts.userId,
    requisitionId: opts.requisitionRowId,
    encryptionKey: opts.encryptionKey,
    providerAccountIds: req.accounts,
    describe: async (accId) => {
      const [details, balances] = await Promise.all([
        client.getAccountDetails(accId),
        client.getAccountBalances(accId).catch(() => ({ balances: [] })),
      ]);
      const iban = normalizeAccountNumber(details.account.iban);
      const primary = pickPrimaryBalance(balances.balances);
      return {
        providerAccountId: accId,
        accountNumber: iban,
        ibanLast4: iban ? iban.slice(-4) : null,
        name: details.account.name ?? details.account.product ?? "Cuenta",
        ownerName: details.account.ownerName ?? null,
        balanceCents: primary ? toCents(primary.balanceAmount.amount) : 0,
        currency: primary?.balanceAmount.currency ?? details.account.currency ?? "EUR",
      };
    },
  });
}

/**
 * One account's booked transactions since `since`, with the balance they led
 * to: null when the bank doesn't answer with one in the account's currency.
 *
 * The bank is asked twice, so a payment can be booked in between and be in the
 * balance only. When the balance says so, the transactions are fetched again;
 * never just in case, as banks allow only a few requests a day.
 */
export async function fetchGoCardlessAccount(
  client: GoCardlessClient,
  opts: { providerAccountId: string; currency: string; since: Date },
): Promise<{ rows: NormalizedTransaction[]; balanceCents: number | null; readAt: Date }> {
  const dateFrom = opts.since.toISOString().slice(0, 10);
  const fetchBooked = async () =>
    (await client.getAccountTransactions(opts.providerAccountId, { dateFrom })).transactions.booked;
  let booked = await fetchBooked();
  const readAt = new Date();
  const { balances } = await client
    .getAccountBalances(opts.providerAccountId)
    .catch(() => ({ balances: [] }));
  if (hasUnfetchedTransaction(balances, booked)) booked = await fetchBooked().catch(() => booked);

  const rows = booked
    .map((t) => normalizeTransaction(t, opts.providerAccountId))
    .filter((t): t is NonNullable<typeof t> => t !== null);
  let balanceCents: number | null = null;
  try {
    balanceCents = syncedBalanceCents(balances, opts.currency, { rows, since: opts.since });
  } catch {
    // An amount that can't be read: the stored balance stays as it was.
  }
  return { rows, balanceCents, readAt };
}

export interface SyncResult {
  inserted: number;
  skipped: number;
  accounts: number;
  /** Accounts whose fetch failed; their cursor did not move. */
  failed: number;
  ruleMatched: number;
}

/**
 * Sync every linked GoCardless account of the user: fetch each account from
 * its own cursor (see `syncWindowStart`), then ingest them all through the
 * pipeline in one run. An account whose fetch fails is left out, so its
 * `last_synced_at` stays put and the next sync covers the gap.
 */
export async function syncGoCardlessAccounts(
  client: GoCardlessClient,
  opts: { userId: number; encryptionKey: Buffer },
): Promise<SyncResult> {
  const rows = await db
    .select({
      accountRowId: accounts.id,
      cipher: accounts.providerAccountId,
      lastSyncedAt: accounts.lastSyncedAt,
      currency: accounts.currency,
    })
    .from(accounts)
    .innerJoin(requisitions, eq(accounts.requisitionId, requisitions.id))
    // Imported accounts aren't GoCardless's to fetch.
    .where(syncedThrough(opts.userId, "gocardless"));

  const parts: AccountIngest[] = [];
  let failed = 0;
  for (const r of rows) {
    try {
      const providerAccountId = decryptField(r.cipher, opts.encryptionKey, FIELD.accountRef);
      const since = syncWindowStart(r.lastSyncedAt);
      // With the new transactions goes the balance they led to. Without it,
      // the past would be worked back from a balance that doesn't hold them.
      const { balanceCents, ...fetched } = await fetchGoCardlessAccount(client, {
        providerAccountId,
        currency: r.currency,
        since,
      });
      parts.push({
        accountId: r.accountRowId,
        ...fetched,
        balance: balanceCents === null ? { mode: "keep" } : { mode: "set", cents: balanceCents },
      });
    } catch (err) {
      failed++;
      console.warn("gocardless fetch failed", r.accountRowId, err);
    }
  }

  const res = await ingestTransactions({
    userId: opts.userId,
    source: "gocardless",
    accounts: parts,
  });
  return {
    inserted: res.inserted,
    skipped: res.duplicates,
    accounts: rows.length,
    failed,
    ruleMatched: res.ruleMatched + res.keywordMatched,
  };
}
