import "server-only";

import { createHash } from "node:crypto";
import { and, asc, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, importBatches, requisitions, transactions } from "@/db/schema";
import { accountNumberDigest, normalizeAccountNumber } from "@/lib/accounts/link";
import {
  DETACHED_REF,
  IMPORTED_INSTITUTION_GCID,
  IMPORTED_REFERENCE,
} from "@/lib/accounts/local-institutions";
import { expectBankCopies } from "@/lib/accounts/targets";
import { decryptField, encryptField, FIELD } from "@/lib/crypto";
import { formatIban, maskAccountNumber } from "@/lib/format/iban";
import { upsertInstitution } from "@/lib/ingest/institutions";
import {
  type BalanceUpdate,
  ImportUndone,
  type IngestRow,
  ingestTransactions,
  nextAppliedSeq,
} from "@/lib/ingest/pipeline";
import type { ParsedCsvRow } from "./csv";

/**
 * CSV-imported transactions live under a synthetic bank connection so the rest
 * of the app (dashboard balance, transactions list joined on accounts →
 * requisitions → institutions) keeps working without special-casing.
 *
 * The chain: institution "Imported" → requisition "imported-local" → account
 * "Imported Transactions". The requisition status is `linked` so the user can
 * see it on the bank-connections page if they want to delete everything, but
 * there's no real GoCardless-side to talk to — the `gocardless*` columns hold
 * placeholder ciphertexts that would fail if the sync worker tried to decrypt
 * them against a non-existent API. That's fine because `syncAllAccountsAction`
 * filters by `requisitions.status = "linked"` AND hits the API — we gate the
 * imported-path elsewhere, below.
 */
const IMPORTED_ACCOUNT_PLACEHOLDER = "imported-local-account";

export interface EnsureImportedAccountResult {
  accountRowId: number;
  institutionRowId: number;
  requisitionRowId: number;
}

/**
 * Idempotent: finds the Imported institution / requisition / account if they
 * already exist, otherwise creates them. Encrypts the placeholder IDs with the
 * session key so decryptField() stays uniform across the codebase.
 *
 * When `iban` is supplied, the account is keyed by the IBAN's keyed digest
 * (`iban_hash`, a per-user blind index) so imports from different banks/cards
 * land in distinct accounts, and its plaintext name shows only a masked
 * number ("ES91 •••• 1332"); the full IBAN is stored encrypted only. When
 * omitted, a single shared "Imported Transactions" fallback is used (for files
 * that don't expose any account identifier).
 *
 * Accounts created before this were named with the full formatted IBAN. Such
 * an account is still found by that name, and is then renamed to the masked
 * form and given its digest, so the plaintext IBAN leaves the database on the
 * next import from that account.
 */
export async function ensureImportedAccount(opts: {
  userId: number;
  encryptionKey: Buffer;
  iban?: string | null;
  currency?: string | null;
}): Promise<EnsureImportedAccountResult> {
  const { userId } = opts;
  const institutionRowId = await upsertInstitution({
    providerInstitutionId: IMPORTED_INSTITUTION_GCID,
    name: "Imported",
    logoUrl: null,
    country: "ES",
  });

  // Requisitions are per-user: scope by userId so two users importing don't
  // share the single "imported-local" requisition row.
  const existingReq = await db
    .select({ id: requisitions.id })
    .from(requisitions)
    .where(
      and(
        eq(requisitions.userId, userId),
        eq(requisitions.institutionId, institutionRowId),
        eq(requisitions.reference, IMPORTED_REFERENCE),
      ),
    )
    .limit(1);

  const requisitionRowId =
    existingReq[0]?.id ??
    (
      await db
        .insert(requisitions)
        .values({
          userId,
          institutionId: institutionRowId,
          providerRequisitionId: encryptField(
            IMPORTED_REFERENCE,
            opts.encryptionKey,
            FIELD.requisitionRef,
          ),
          status: "linked",
          reference: IMPORTED_REFERENCE,
          link: null,
          expiresAt: null,
        })
        .returning({ id: requisitions.id })
    )[0]?.id;

  if (!requisitionRowId) throw new Error("failed to ensure imported requisition");

  const accountName = opts.iban ? maskAccountNumber(opts.iban) : "Imported Transactions";
  const ibanLast4 = opts.iban ? opts.iban.slice(-4) : null;
  const ibanHash = opts.iban ? accountNumberDigest(opts.iban, opts.encryptionKey) : null;

  // Find the account within the imported requisition without decrypting
  // every `providerAccountId`: by digest when there is an IBAN, otherwise by
  // the fixed fallback name.
  const inImported = and(eq(accounts.userId, userId), eq(accounts.requisitionId, requisitionRowId));
  const byKey = ibanHash
    ? and(inImported, eq(accounts.ibanHash, ibanHash))
    : and(inImported, eq(accounts.name, accountName));
  const findByKey = async () =>
    (await db.select({ id: accounts.id }).from(accounts).where(byKey).limit(1))[0]?.id;
  let existingId = await findByKey();

  if (opts.iban) {
    while (existingId === undefined) {
      const legacy = await findLegacyAccount({
        where: inImported,
        iban: opts.iban,
        encryptionKey: opts.encryptionKey,
      });
      if (!legacy) break;
      // Only while it is as it was read: another import may take it first, for
      // this number (found by its digest next) or for another one with the
      // same mask (then it is no longer a candidate).
      const [claimed] = await db
        .update(accounts)
        .set({
          name: accountName,
          ibanHash,
          // The number again: after a PIN reset the stored one was `DETACHED_REF`.
          providerAccountId: encryptField(opts.iban, opts.encryptionKey, FIELD.accountRef),
        })
        .where(
          and(
            inImported,
            eq(accounts.id, legacy.id),
            eq(accounts.providerAccountId, legacy.providerAccountId),
            legacy.ibanHash === null
              ? isNull(accounts.ibanHash)
              : eq(accounts.ibanHash, legacy.ibanHash),
          ),
        )
        .returning({ id: accounts.id });
      existingId = claimed?.id ?? (await findByKey());
    }
  }

  const accountRowId =
    existingId ??
    (
      await db
        .insert(accounts)
        .values({
          userId,
          requisitionId: requisitionRowId,
          providerAccountId: encryptField(
            opts.iban ?? IMPORTED_ACCOUNT_PLACEHOLDER,
            opts.encryptionKey,
            FIELD.accountRef,
          ),
          ibanLast4,
          ibanHash,
          name: accountName,
          ownerName: null,
          balanceCents: 0,
          currency: opts.currency ?? "EUR",
        })
        .returning({ id: accounts.id })
    )[0]?.id;

  if (!accountRowId) throw new Error("failed to ensure imported account");

  return { accountRowId, institutionRowId, requisitionRowId };
}

/**
 * The account rows in `currency` with no account number go to, from a manual
 * entry or a CSV without an IBAN: the shared imported account when it is in
 * that currency, otherwise one imported account per currency ("Imported
 * Transactions · USD"). Both entry points use it, so neither relabels the
 * other's account. An account's balance is the sum of its rows, so it only
 * ever holds rows in its own currency.
 *
 * Except where it already doesn't: before currencies had accounts of their
 * own, every file without an IBAN went to the shared one. A currency already
 * there stays there, so importing such a file again finds its rows (they are
 * matched per account) instead of adding them twice elsewhere. `currency` in
 * the result is the account's own, which differs from the rows' there.
 */
export async function ensureManualAccount(opts: {
  userId: number;
  encryptionKey: Buffer;
  currency: string;
}): Promise<EnsureImportedAccountResult & { currency: string }> {
  const currency = opts.currency.toUpperCase();
  const shared = await ensureImportedAccount({ ...opts, currency });
  const [row] = await db
    .select({ currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.userId, opts.userId), eq(accounts.id, shared.accountRowId)))
    .limit(1);
  const sharedCurrency = (row?.currency ?? "EUR").toUpperCase();
  if (sharedCurrency === currency) return { ...shared, currency };
  const [legacy] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, opts.userId),
        eq(transactions.accountId, shared.accountRowId),
        eq(sql`upper(${transactions.currency})`, currency),
      ),
    )
    .limit(1);
  if (legacy) return { ...shared, currency: sharedCurrency };

  const name = `Imported Transactions · ${currency}`;
  const where = and(
    eq(accounts.userId, opts.userId),
    eq(accounts.requisitionId, shared.requisitionRowId),
    eq(accounts.name, name),
  );
  const first = async () =>
    (
      await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(where)
        .orderBy(asc(accounts.id))
        .limit(1)
    )[0]?.id;
  const found = await first();
  const created =
    found ??
    (
      await db
        .insert(accounts)
        .values({
          userId: opts.userId,
          requisitionId: shared.requisitionRowId,
          providerAccountId: encryptField(
            `${IMPORTED_ACCOUNT_PLACEHOLDER}:${currency}`,
            opts.encryptionKey,
            FIELD.accountRef,
          ),
          ibanLast4: null,
          ibanHash: null,
          name,
          ownerName: null,
          balanceCents: 0,
          currency,
        })
        .returning({ id: accounts.id })
    )[0]?.id;
  if (!created) throw new Error("failed to ensure manual account");
  // Two first entries at once can both miss the lookup: the oldest row wins,
  // and a request that made a later one removes it before writing to it.
  const accountRowId = found ?? (await first()) ?? created;
  if (accountRowId !== created) {
    await db
      .delete(accounts)
      .where(and(eq(accounts.userId, opts.userId), eq(accounts.id, created)));
  }
  return { ...shared, accountRowId, currency };
}

interface LegacyAccount {
  id: number;
  providerAccountId: string;
  ibanHash: string | null;
}

/**
 * A row from before digests: named with the full IBAN, or already masked by
 * `scripts/mask-account-ibans.ts` but without a digest (that script has no
 * data key). A masked name is not an identity (two IBANs can share
 * "ES13 •••• 1234"), so a candidate is adopted only when its encrypted
 * account number decrypts to this IBAN. Returns the row as read, for the
 * caller to claim, or null.
 *
 * One exception: an account whose number a PIN reset took (`DETACHED_REF`,
 * or a value that doesn't open with this key: an import already running
 * during the reset wrote it, digest included, with the old one). The masked
 * name is all that is left of it, so it is adopted when it is the only such account under this mask; otherwise the
 * statement opens a new account, since a wrong merge would be worse than a
 * second one.
 */
async function findLegacyAccount(opts: {
  where: SQL | undefined;
  iban: string;
  encryptionKey: Buffer;
}): Promise<LegacyAccount | null> {
  const wanted = normalizeAccountNumber(opts.iban);
  const candidates = await db
    .select({
      id: accounts.id,
      providerAccountId: accounts.providerAccountId,
      ibanHash: accounts.ibanHash,
    })
    .from(accounts)
    .where(
      and(
        opts.where,
        or(
          eq(accounts.name, formatIban(opts.iban)),
          eq(accounts.name, maskAccountNumber(opts.iban)),
        ),
      ),
    );
  const detached: LegacyAccount[] = [];
  for (const c of candidates) {
    let stored: string;
    try {
      stored = decryptField(c.providerAccountId, opts.encryptionKey, FIELD.accountRef);
    } catch {
      stored = DETACHED_REF;
    }
    if (stored === DETACHED_REF) detached.push(c);
    else if (normalizeAccountNumber(stored) === wanted) return c;
  }
  return detached.length === 1 ? (detached[0] ?? null) : null;
}

/**
 * Stable, deterministic ID for a CSV row so a re-upload of the same file
 * doesn't double-insert. Uses only the fields the user directly provided —
 * not the line number, which shifts when rows are added/removed.
 *
 * Format: `importCsv:<sha256-hex>` — prefixed so it can never collide with a
 * real GoCardless transaction ID (those are opaque bank strings).
 */
export function dedupeIdFor(row: {
  date: Date;
  amountCents: number;
  currency: string;
  merchant: string | null;
  description: string;
}): string {
  const parts = [
    row.date.toISOString().slice(0, 10),
    String(row.amountCents),
    row.currency,
    (row.merchant ?? "").trim().toLowerCase(),
    row.description.trim().toLowerCase(),
  ].join("|");
  const hash = createHash("sha256").update(parts).digest("hex").slice(0, 32);
  return `importCsv:${hash}`;
}

/** What an import into an account the user chose does to its balance. */
function chosenBalance(
  chosen: { balanceMode: "add" | "set" | "keep" },
  stated: number | null | undefined,
): BalanceUpdate {
  if (chosen.balanceMode === "set" && stated != null) return { mode: "set", cents: stated };
  return { mode: chosen.balanceMode === "add" ? "add" : "keep" };
}

export interface ImportParsedRowsResult {
  inserted: number;
  duplicates: number;
  /**
   * Rows collapsed against another row in the same file. Always 0 now:
   * identical rows in one file are distinct transactions and get occurrence
   * ordinals (see `withOccurrenceOrdinals`). Kept for the import UI.
   */
  intraBatchDuplicates: number;
  /** Rows already present in this account. */
  existingDuplicates: number;
  /** Inserted rows categorized by one of the user's rules / by a keyword. */
  ruleMatched: number;
  keywordMatched: number;
  batchId: number;
  /** First parsed row (if any) — useful for debugging mis-mapped columns. */
  sampleRow?: {
    date: string;
    amountCents: number;
    currency: string;
    merchant: string | null;
    description: string;
  };
}

/**
 * Import parsed rows through the ingestion pipeline (`lib/ingest/pipeline`):
 * content-hash identities with occurrence ordinals, rules and keywords applied
 * before insert, chunked idempotent inserts, then one atomic finalize that
 * sets the balance and completes the import batch. Uncategorized rows fall
 * into the normal "needs review" flow.
 *
 * The batch row is created first as "running", so a crash mid-import leaves a
 * visible, undoable partial import; re-importing the same file adds only the
 * missing rows.
 */
export async function importParsedRows(
  rows: ParsedCsvRow[],
  opts: {
    userId: number;
    accountRowId: number;
    /**
     * Where rows in another currency go, by upper-case code, instead of
     * `accountRowId` (a file without an IBAN; see `ensureManualAccount`). All
     * of them belong to this one import batch.
     */
    accountByCurrency?: ReadonlyMap<string, number>;
    /** Updates `accountRowId`'s currency when set. */
    currency?: string;
    filename?: string;
    /**
     * When true, skip dedupe entirely: each row gets the batch id and its row
     * index appended to its hash, so every row is new. Use when the user is
     * sure the file contains genuinely-new transactions that dedupe is
     * mistakenly flagging as duplicates.
     */
    forceReimport?: boolean;
    /**
     * Authoritative current balance of `accountRowId`, pulled from the export's metadata header
     * (e.g. Santander's "Saldo: 2.832,29 EUR"). When set, we trust it as the
     * account's current balance rather than recomputing from the sum of
     * imported transactions — bank exports usually contain only a recent
     * window of activity, so summing rows produces a meaningless number.
     */
    accountBalanceCents?: number | null;
    /**
     * Set when the user chose `accountRowId` for the whole file: what the
     * import does to its balance, recorded with the batch so that undoing it
     * does the opposite. "set" needs `accountBalanceCents`.
     */
    chosen?: {
      balanceMode: "add" | "set" | "keep";
      /** It is a bank's account: rows the bank already brought are skipped. */
      fromBank: boolean;
      /** The account's currency when it was chosen: the rows go in only while it still is. */
      currency: string;
    };
  },
): Promise<ImportParsedRowsResult> {
  // Always create a batch record so import history is complete, even if all
  // rows turn out to be duplicates. Finalize fills the counts.
  const batchRow = await db
    .insert(importBatches)
    .values({
      userId: opts.userId,
      filename: opts.filename ?? null,
      rowsParsed: rows.length,
      status: "running",
      ...(opts.chosen
        ? {
            accountId: opts.accountRowId,
            balanceMode: opts.chosen.balanceMode,
            // An "add" moves the balance as its rows go in, from now on.
            ...(opts.chosen.balanceMode === "add" ? { balanceAppliedSeq: nextAppliedSeq } : {}),
          }
        : {}),
    })
    .returning({ id: importBatches.id });
  const batchId = batchRow[0]?.id;
  if (!batchId) throw new Error("failed to create import batch");

  if (opts.chosen?.fromBank && rows.length > 0) {
    const latest = rows.reduce((max, r) => Math.max(max, r.date.getTime()), 0);
    await expectBankCopies(opts.userId, opts.accountRowId, new Date(latest));
  }

  // Every row's identity is its content hash; the pipeline gives identical
  // rows in one file occurrence ordinals. Force-reimport makes every row new
  // by appending the batch id and row index instead.
  const byAccount = new Map<number, IngestRow[]>([[opts.accountRowId, []]]);
  rows.forEach((r, idx) => {
    const baseId = dedupeIdFor({
      date: r.date,
      amountCents: r.amountCents,
      currency: r.currency,
      merchant: r.merchant,
      description: r.description,
    });
    const accountId = opts.accountByCurrency?.get(r.currency.toUpperCase()) ?? opts.accountRowId;
    const part = byAccount.get(accountId) ?? [];
    byAccount.set(accountId, part);
    part.push({
      externalId: opts.forceReimport ? `${baseId}:b${batchId}:${idx}` : baseId,
      externalIdDerived: !opts.forceReimport,
      bookingDate: r.date,
      valueDate: null,
      amountCents: r.amountCents,
      currency: r.currency,
      merchantName: r.merchant,
      rawDescription: r.description,
    });
  });

  const ownBalance = opts.chosen ? chosenBalance(opts.chosen, opts.accountBalanceCents) : null;

  // Prefer the export's own balance header (a real "current balance" snapshot
  // from the bank). Otherwise sum the account's rows — sensible only when the
  // import is the user's full ledger, but the best available. An account with
  // rows in several currencies has no such sum: see `BalanceUpdate`. An account
  // the user chose has a balance of its own, which the rows add to at most.
  const result = await ingestTransactions({
    userId: opts.userId,
    source: "csv",
    importBatchId: batchId,
    accounts: [...byAccount].map(([accountId, part]) => {
      const main = accountId === opts.accountRowId;
      return {
        accountId,
        rows: part,
        balance:
          ownBalance ??
          (main && opts.accountBalanceCents != null
            ? { mode: "set" as const, cents: opts.accountBalanceCents }
            : { mode: "sum" as const }),
        currency: main ? (opts.currency ?? null) : null,
        matchStored: opts.chosen?.fromBank ? !opts.forceReimport : undefined,
        expect: opts.chosen ? { currency: opts.chosen.currency } : undefined,
      };
    }),
  }).catch(async (err: unknown) => {
    // Undone from the history while it ran: a row's batch is gone (the foreign
    // key refuses it), or finalize found none.
    if (err instanceof ImportUndone) throw err;
    const [still] = await db
      .select({ id: importBatches.id })
      .from(importBatches)
      .where(eq(importBatches.id, batchId));
    throw still ? err : new ImportUndone(batchId);
  });

  // Pick a sample from the parsed rows (not just inserted ones) so the user
  // can verify column mapping even when every row was deduped.
  const first = rows[0];
  const sampleRow = first
    ? {
        date: first.date.toISOString().slice(0, 10),
        amountCents: first.amountCents,
        currency: first.currency,
        merchant: first.merchant,
        description: first.description,
      }
    : undefined;

  return {
    inserted: result.inserted,
    duplicates: result.duplicates,
    intraBatchDuplicates: 0,
    existingDuplicates: result.duplicates,
    ruleMatched: result.ruleMatched,
    keywordMatched: result.keywordMatched,
    batchId,
    sampleRow,
  };
}
