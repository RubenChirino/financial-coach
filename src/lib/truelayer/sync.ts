import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, requisitions } from "@/db/schema";
import { type LinkResult, linkProviderAccounts, normalizeAccountNumber } from "@/lib/accounts/link";
import { decryptField, encryptField, FIELD } from "@/lib/crypto";
import { upsertInstitution } from "@/lib/ingest/institutions";
import {
  type AccountIngest,
  type IngestRow,
  ingestTransactions,
  syncWindowStart,
} from "@/lib/ingest/pipeline";
import type { TrueLayerClient, TrueLayerConnectionTokens } from "./client";
import { decimalToCents, normalizeTrueLayerTransaction } from "./normalize";
import type { TrueLayerAccount } from "./types";

const TOKEN_REFRESH_BUFFER_MS = 60 * 1000;

function serializeTokens(tokens: TrueLayerConnectionTokens): string {
  return JSON.stringify(tokens);
}

function parseTokens(raw: string): TrueLayerConnectionTokens {
  const parsed = JSON.parse(raw) as Partial<TrueLayerConnectionTokens>;
  if (!parsed.accessToken || !parsed.refreshToken || typeof parsed.expiresAt !== "number") {
    throw new Error("invalid TrueLayer tokens blob");
  }
  return parsed as TrueLayerConnectionTokens;
}

/**
 * Upsert a TrueLayer "institution" row keyed by `tl_<provider_id>` to avoid
 * colliding with GoCardless institution IDs on the unique index.
 */
export async function upsertTrueLayerInstitution(opts: {
  providerId: string;
  displayName: string;
  logoUrl: string | null;
  country: string;
}): Promise<number> {
  return upsertInstitution({
    providerInstitutionId: `tl_${opts.providerId}`,
    name: opts.displayName,
    logoUrl: opts.logoUrl,
    country: opts.country,
  });
}

/**
 * Create a pending TrueLayer "requisition" row — analogous to GoCardless's
 * requisition but the encrypted blob stores `{accessToken, refreshToken,
 * expiresAt}` once the OAuth callback completes. Before that, the blob holds
 * an empty placeholder so the NOT-NULL constraint is satisfied.
 */
export async function createTrueLayerPendingConnection(opts: {
  userId: number;
  reference: string;
  encryptionKey: Buffer;
  /** Temporary placeholder institution — real one is resolved after consent. */
  placeholderInstitutionId: number;
}): Promise<{ requisitionRowId: number }> {
  const placeholder = encryptField(
    JSON.stringify({ accessToken: "", refreshToken: "", expiresAt: 0 }),
    opts.encryptionKey,
    FIELD.requisitionRef,
  );

  const inserted = await db
    .insert(requisitions)
    .values({
      userId: opts.userId,
      institutionId: opts.placeholderInstitutionId,
      provider: "truelayer",
      providerRequisitionId: placeholder,
      status: "created",
      reference: opts.reference,
      link: null,
    })
    .returning({ id: requisitions.id });
  const id = inserted[0]?.id;
  if (!id) throw new Error("failed to insert requisition");
  return { requisitionRowId: id };
}

/**
 * After the OAuth callback produces an authorization code, exchange it for
 * tokens, resolve the real provider, flip the requisition to "linked", and
 * link its accounts through `linkProviderAccounts` (new, continued, or a
 * question for the user).
 */
export async function finalizeTrueLayerConnection(
  client: TrueLayerClient,
  opts: {
    userId: number;
    requisitionRowId: number;
    code: string;
    redirectUri: string;
    encryptionKey: Buffer;
  },
): Promise<LinkResult> {
  const tokenRes = await client.exchangeCode(opts.code, opts.redirectUri);
  if (!tokenRes.refresh_token) {
    throw new Error(
      "TrueLayer did not return a refresh_token — did the consent include offline_access?",
    );
  }
  const tokens: TrueLayerConnectionTokens = {
    accessToken: tokenRes.access_token,
    refreshToken: tokenRes.refresh_token,
    expiresAt: Date.now() + tokenRes.expires_in * 1000,
  };

  const tlAccounts = await client.listAccounts(tokens.accessToken);
  if (tlAccounts.length === 0) {
    // Persist tokens so the user can retry sync, but mark the requisition
    // linked-with-no-accounts by leaving status as "created" so the UI treats
    // it as an incomplete connection.
    await db
      .update(requisitions)
      .set({
        providerRequisitionId: encryptField(
          serializeTokens(tokens),
          opts.encryptionKey,
          FIELD.requisitionRef,
        ),
      })
      .where(and(eq(requisitions.userId, opts.userId), eq(requisitions.id, opts.requisitionRowId)));
    return { accountIds: [], created: 0, adopted: 0, pendingChoices: 0 };
  }

  // Resolve the institution from the first account's provider (TrueLayer
  // groups accounts under a single bank per consent).
  const first = tlAccounts[0];
  if (!first) throw new Error("no TrueLayer accounts returned");
  const institutionRowId = await upsertTrueLayerInstitution({
    providerId: first.provider.provider_id,
    displayName: first.provider.display_name ?? first.provider.provider_id,
    logoUrl: first.provider.logo_uri ?? null,
    country: guessCountryFromProviderId(first.provider.provider_id),
  });

  // Tokens and institution first. The status is committed in the same batch
  // as the account links (`commitWith`): "linked" means the accounts are
  // linked too, and an account is never moved to a consent that sync, which
  // starts from linked consents, would skip. If that batch fails, nothing of
  // it lands and the consent stays "created".
  const where = and(
    eq(requisitions.userId, opts.userId),
    eq(requisitions.id, opts.requisitionRowId),
  );
  await db
    .update(requisitions)
    .set({
      institutionId: institutionRowId,
      providerRequisitionId: encryptField(
        serializeTokens(tokens),
        opts.encryptionKey,
        FIELD.requisitionRef,
      ),
    })
    .where(where);

  const byId = new Map(tlAccounts.map((acc) => [acc.account_id, acc]));
  const result = await linkProviderAccounts({
    userId: opts.userId,
    requisitionId: opts.requisitionRowId,
    encryptionKey: opts.encryptionKey,
    providerAccountIds: tlAccounts.map((acc) => acc.account_id),
    commitWith: [db.update(requisitions).set({ status: "linked" }).where(where)],
    describe: async (accountId) => {
      const acc = byId.get(accountId);
      if (!acc) throw new Error("unknown TrueLayer account");
      const balance = await client.getBalance(tokens.accessToken, acc.account_id).catch(() => null);
      const n = acc.account_number;
      const iban = normalizeAccountNumber(n?.iban);
      const accountNumber =
        iban ?? (n?.sort_code && n.number ? normalizeAccountNumber(n.sort_code + n.number) : null);
      return {
        providerAccountId: acc.account_id,
        accountNumber,
        ibanLast4: iban ? iban.slice(-4) : (n?.number?.slice(-4) ?? null),
        name: acc.display_name || acc.account_type || "Account",
        ownerName: null,
        balanceCents: balance ? decimalToCents(balance.current) : 0,
        currency: acc.currency || "GBP",
      };
    },
  });
  return result;
}

/**
 * Return a valid access token for a TrueLayer connection, refreshing it (and
 * persisting the rotated pair) if it's within the refresh buffer.
 */
export async function getValidAccessToken(
  client: TrueLayerClient,
  opts: { userId: number; requisitionRowId: number; encryptionKey: Buffer },
): Promise<string> {
  const row = await db
    .select({ blob: requisitions.providerRequisitionId })
    .from(requisitions)
    .where(and(eq(requisitions.userId, opts.userId), eq(requisitions.id, opts.requisitionRowId)))
    .limit(1);
  const rec = row[0];
  if (!rec) throw new Error("requisition not found");

  const tokens = parseTokens(decryptField(rec.blob, opts.encryptionKey, FIELD.requisitionRef));
  if (tokens.accessToken && tokens.expiresAt - TOKEN_REFRESH_BUFFER_MS > Date.now()) {
    return tokens.accessToken;
  }

  if (!tokens.refreshToken) throw new Error("TrueLayer token expired and no refresh_token stored");
  const refreshed = await client.refreshAccessToken(tokens.refreshToken);
  const next: TrueLayerConnectionTokens = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token ?? tokens.refreshToken,
    expiresAt: Date.now() + refreshed.expires_in * 1000,
  };
  await db
    .update(requisitions)
    .set({
      providerRequisitionId: encryptField(
        serializeTokens(next),
        opts.encryptionKey,
        FIELD.requisitionRef,
      ),
    })
    .where(and(eq(requisitions.userId, opts.userId), eq(requisitions.id, opts.requisitionRowId)));
  return next.accessToken;
}

/** Fetch and normalize one account's transactions since `since`. */
export async function fetchTrueLayerAccount(
  client: TrueLayerClient,
  opts: { tlAccountId: string; accessToken: string; since: Date },
): Promise<IngestRow[]> {
  const from = opts.since.toISOString().slice(0, 10);
  const txs = await client.getTransactions(opts.accessToken, opts.tlAccountId, { from });
  return txs
    .map((t) => normalizeTrueLayerTransaction(t, opts.tlAccountId))
    .filter((t): t is NonNullable<typeof t> => t !== null);
}

export interface TrueLayerSyncResult {
  inserted: number;
  skipped: number;
  accounts: number;
  /** Accounts whose fetch failed; their cursor did not move. */
  failed: number;
  ruleMatched: number;
}

/**
 * Sync every linked TrueLayer account of the user: one access token per
 * connection, each account fetched from its own cursor, then one pipeline
 * run for all of them. A failed account keeps its `last_synced_at`.
 */
export async function syncTrueLayerAccounts(
  client: TrueLayerClient,
  opts: { userId: number; encryptionKey: Buffer },
): Promise<TrueLayerSyncResult> {
  const rows = await db
    .select({
      accountRowId: accounts.id,
      cipher: accounts.providerAccountId,
      lastSyncedAt: accounts.lastSyncedAt,
      currency: accounts.currency,
      requisitionId: requisitions.id,
    })
    .from(accounts)
    .innerJoin(requisitions, eq(accounts.requisitionId, requisitions.id))
    .where(
      and(
        eq(requisitions.userId, opts.userId),
        eq(requisitions.status, "linked"),
        eq(requisitions.provider, "truelayer"),
      ),
    );

  const tokenByRequisition = new Map<number, string>();
  const parts: AccountIngest[] = [];
  let failed = 0;
  for (const r of rows) {
    try {
      let accessToken = tokenByRequisition.get(r.requisitionId);
      if (!accessToken) {
        accessToken = await getValidAccessToken(client, {
          userId: opts.userId,
          requisitionRowId: r.requisitionId,
          encryptionKey: opts.encryptionKey,
        });
        tokenByRequisition.set(r.requisitionId, accessToken);
      }
      const tlAccountId = decryptField(r.cipher, opts.encryptionKey, FIELD.accountRef);
      const rows = await fetchTrueLayerAccount(client, {
        tlAccountId,
        accessToken,
        since: syncWindowStart(r.lastSyncedAt),
      });
      // With the new transactions goes the balance they led to; when the bank
      // doesn't answer with one in the account's currency, it stays as it was.
      const readAt = new Date();
      const balance = await client.getBalance(accessToken, tlAccountId).catch(() => null);
      parts.push({
        accountId: r.accountRowId,
        rows,
        balance:
          balance?.currency?.toUpperCase() === r.currency.toUpperCase()
            ? { mode: "set", cents: decimalToCents(balance.current) }
            : { mode: "keep" },
        readAt,
      });
    } catch (err) {
      failed++;
      console.warn("truelayer fetch failed", r.accountRowId, err);
    }
  }

  const res = await ingestTransactions({
    userId: opts.userId,
    source: "truelayer",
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

export type { TrueLayerAccount };

/**
 * Heuristic country mapping from the TrueLayer provider_id slug. Covers the
 * common prefixes; unknown providers default to GB (TrueLayer's home market).
 */
function guessCountryFromProviderId(providerId: string): string {
  const id = providerId.toLowerCase();
  if (id.includes("-fr-") || id.startsWith("fr-")) return "FR";
  if (id.includes("-de-") || id.startsWith("de-")) return "DE";
  if (id.includes("-es-") || id.startsWith("es-")) return "ES";
  if (id.includes("-ie-") || id.startsWith("ie-")) return "IE";
  if (id.includes("-it-") || id.startsWith("it-")) return "IT";
  if (id.includes("-nl-") || id.startsWith("nl-")) return "NL";
  if (id.includes("-pl-") || id.startsWith("pl-")) return "PL";
  if (id.includes("-pt-") || id.startsWith("pt-")) return "PT";
  return "GB";
}
