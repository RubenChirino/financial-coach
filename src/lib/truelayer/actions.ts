"use server";

import { and, eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { db } from "@/db/client";
import { accountLinkChoices, accounts, requisitions } from "@/db/schema";
import { hasLinkedAccounts, NOTHING_LINKED } from "@/lib/accounts/linked";
import { isRemovedPerson } from "@/lib/auth/removed";
import { getCurrentSession } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { bindLinkState, linkStateMatches, newLinkState } from "@/lib/security/link-state";
import { callbackOrigin, siteHostMismatch } from "@/lib/security/origin";
import { TrueLayerClient, type TrueLayerCredentials, TrueLayerError } from "./client";
import {
  deleteTrueLayerCredentials,
  loadTrueLayerCredentials,
  saveTrueLayerCredentials,
} from "./credentials";
import {
  createTrueLayerPendingConnection,
  finalizeTrueLayerConnection,
  syncTrueLayerAccounts,
  upsertTrueLayerInstitution,
} from "./sync";

export interface TLActionOk<T = undefined> {
  ok: true;
  data?: T;
}
export interface TLActionErr {
  ok: false;
  error: string;
}
export type TLActionResult<T = undefined> = TLActionOk<T> | TLActionErr;

async function requireSession() {
  const session = await getCurrentSession();
  if (!session) throw new Error("unauthenticated");
  // Only bank-linking / sync writes call this — never read-only guests.
  if (session.isGuest) throw new Error("guestReadOnly");
  return session;
}

async function requireClient(userId: number, encryptionKey: Buffer): Promise<TrueLayerClient> {
  const creds = await loadTrueLayerCredentials(userId, encryptionKey);
  if (!creds) throw new Error("noTrueLayerCredentials");
  return new TrueLayerClient(creds);
}

function humanizeError(err: unknown): string {
  if (isRemovedPerson(err)) return "unauthenticated";
  if (err instanceof TrueLayerError) {
    const b = err.body as { error?: string; error_description?: string; message?: string } | null;
    return b?.error_description ?? b?.message ?? b?.error ?? `TrueLayer ${err.status}`;
  }
  if (err instanceof Error) return err.message;
  return "unknown";
}

async function originFromHeaders(): Promise<string> {
  const h = await headers();
  return callbackOrigin({ siteUrl: process.env.NEXT_PUBLIC_SITE_URL, host: h.get("host") });
}

/**
 * A message when this request isn't on NEXT_PUBLIC_SITE_URL's host: the bank
 * returns to that host, where this browser's link-state cookie wouldn't be.
 */
async function startedOffSite(): Promise<string | null> {
  const h = await headers();
  const site = siteHostMismatch({ siteUrl: process.env.NEXT_PUBLIC_SITE_URL, host: h.get("host") });
  return site ? `Open the app at ${site} to connect a bank: the bank sends you back there.` : null;
}

export async function saveTrueLayerCredentialsAction(formData: FormData): Promise<TLActionResult> {
  try {
    const session = await requireSession();
    const clientId = String(formData.get("clientId") ?? "").trim();
    const clientSecret = String(formData.get("clientSecret") ?? "").trim();
    const environment =
      String(formData.get("environment") ?? "sandbox").trim() === "live" ? "live" : "sandbox";
    if (!clientId || !clientSecret) return { ok: false, error: "missingFields" };

    const creds: TrueLayerCredentials = { clientId, clientSecret, environment };
    await saveTrueLayerCredentials(session.userId, session.encryptionKey, creds);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: humanizeError(err) };
  }
}

export async function deleteTrueLayerCredentialsAction(): Promise<TLActionResult> {
  try {
    const session = await requireSession();
    await deleteTrueLayerCredentials(session.userId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: humanizeError(err) };
  }
}

export async function hasTrueLayerCredentialsAction(): Promise<boolean> {
  const session = await getCurrentSession();
  if (!session) return false;
  return (await loadTrueLayerCredentials(session.userId, session.encryptionKey)) !== null;
}

/**
 * Kick off a TrueLayer OAuth consent flow. Returns the hosted-auth URL the
 * client should redirect to; we've already pre-inserted a placeholder
 * requisition keyed by `reference` (TrueLayer returns it as `state`).
 */
export async function startTrueLayerLinkAction(
  /** ISO-3166-1 alpha-2 country code (e.g. "ES", "GB"). When provided,
   *  TrueLayer's bank-picker is pre-filtered to institutions from that country. */
  country?: string,
): Promise<TLActionResult<{ link: string; reference: string }>> {
  try {
    const session = await requireSession();
    const client = await requireClient(session.userId, session.encryptionKey);

    // We don't know the real bank yet — use a placeholder institution row so
    // the requisition.institutionId FK is satisfied. It gets overwritten in
    // the callback once we call listAccounts.
    const placeholderId = await upsertTrueLayerInstitution({
      providerId: "pending",
      displayName: "TrueLayer (pending)",
      logoUrl: null,
      country: country ?? "GB",
    });

    const elsewhere = await startedOffSite();
    if (elsewhere) return { ok: false, error: elsewhere };
    const reference = newLinkState("tl");
    bindLinkState(await cookies(), reference);
    await createTrueLayerPendingConnection({
      userId: session.userId,
      reference,
      encryptionKey: session.encryptionKey,
      placeholderInstitutionId: placeholderId,
    });

    const origin = await originFromHeaders();
    const redirectUri = `${origin}/settings/bank/truelayer/callback`;
    const link = client.buildAuthUrl({ redirectUri, state: reference, country });
    return { ok: true, data: { link, reference } };
  } catch (err) {
    return { ok: false, error: humanizeError(err) };
  }
}

/** What a finished TrueLayer link holds: its accounts and the ones still waiting for the user. */
async function linkedSummary(
  userId: number,
  requisitionId: number,
): Promise<{ accountCount: number; pendingChoices: number }> {
  const [linked, waiting] = await Promise.all([
    db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.requisitionId, requisitionId))),
    db
      .select({ id: accountLinkChoices.id })
      .from(accountLinkChoices)
      .where(
        and(
          eq(accountLinkChoices.userId, userId),
          eq(accountLinkChoices.requisitionId, requisitionId),
        ),
      ),
  ]);
  return { accountCount: linked.length, pendingChoices: waiting.length };
}

/**
 * Handle the OAuth callback: exchange the `code` for tokens, list accounts,
 * and persist everything. Called from the callback page after TrueLayer
 * redirects back with `?code=...&state=<reference>`.
 */
export async function finalizeTrueLayerLinkAction(
  reference: string,
  code: string,
): Promise<TLActionResult<{ accountCount: number; pendingChoices: number }>> {
  try {
    const session = await requireSession();
    // Only the browser that started this consent may finish it (login CSRF).
    if (!linkStateMatches(await cookies(), reference))
      return { ok: false, error: "linkStateMismatch" };
    const client = await requireClient(session.userId, session.encryptionKey);

    const row = await db
      .select()
      .from(requisitions)
      .where(
        and(
          eq(requisitions.userId, session.userId),
          eq(requisitions.reference, reference),
          eq(requisitions.provider, "truelayer"),
        ),
      )
      .limit(1);
    const req = row[0];
    if (!req) return { ok: false, error: "requisitionNotFound" };
    // Single use: a linked consent can't have its tokens replaced by a
    // replayed callback. Reloading the callback page of a finished link
    // (same browser, state cookie still valid) reports that link again
    // instead of exchanging the code a second time.
    if (req.status === "linked") {
      return { ok: true, data: await linkedSummary(session.userId, req.id) };
    }
    if (req.status !== "created") return { ok: false, error: "alreadyLinked" };

    const origin = await originFromHeaders();
    const redirectUri = `${origin}/settings/bank/truelayer/callback`;

    const linked = await finalizeTrueLayerConnection(client, {
      userId: session.userId,
      requisitionRowId: req.id,
      code,
      redirectUri,
      encryptionKey: session.encryptionKey,
    });
    return {
      ok: true,
      data: { accountCount: linked.accountIds.length, pendingChoices: linked.pendingChoices },
    };
  } catch (err) {
    return { ok: false, error: humanizeError(err) };
  }
}

/**
 * Sync every linked TrueLayer-backed account for the current user. Mirrors
 * `syncAllAccountsAction` in the GoCardless module but operates only on the
 * "truelayer" provider rows.
 */
export async function syncAllTrueLayerAccountsAction(): Promise<
  TLActionResult<{
    inserted: number;
    skipped: number;
    accounts: number;
    failed: number;
    ruleMatched: number;
  }>
> {
  try {
    const session = await requireSession();
    // Without keys there is nothing to sync, unless accounts were linked
    // with them: then this sync failed, and says so.
    if (!(await hasLinkedAccounts(session.userId, "truelayer"))) {
      return { ok: true, data: NOTHING_LINKED };
    }
    const client = await requireClient(session.userId, session.encryptionKey);
    const { inserted, skipped, accounts, failed, ruleMatched } = await syncTrueLayerAccounts(
      client,
      {
        userId: session.userId,
        encryptionKey: session.encryptionKey,
      },
    );
    return { ok: true, data: { inserted, skipped, accounts, failed, ruleMatched } };
  } catch (err) {
    return { ok: false, error: humanizeError(err) };
  }
}

// Re-export types for convenience on the call-site.
export type { TrueLayerCredentials } from "./client";
