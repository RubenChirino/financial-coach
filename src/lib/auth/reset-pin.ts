import "server-only";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  accountLinkChoices,
  accounts,
  providerCredentials,
  requisitions,
  sessions,
  users,
} from "@/db/schema";
import {
  DETACHED_REF,
  IMPORTED_REFERENCE,
  MANUAL_REFERENCE,
} from "@/lib/accounts/local-institutions";
import { encryptField, FIELD, generateDataKey, generateSalt, wrapDataKey } from "@/lib/crypto";
import { pinKeySource } from "./keys";
import { ownerExists } from "./people";
import { pinVerifier } from "./pin";

/**
 * The owner gives a member who forgot their PIN a new one.
 *
 * Their data key was wrapped under the forgotten PIN and nobody else holds
 * it, so it is gone; they get a new one. What was encrypted under the old key
 * goes with it, and only that (`FIELD` in `src/lib/crypto.ts`, plus the
 * account-number index keyed by it):
 *  - stored provider keys and pending "is this the same account?" questions
 *    are deleted;
 *  - bank connections (GoCardless, TrueLayer) are `revoked`: sync skips them,
 *    and the person links the bank again. Their accounts stay, with every
 *    transaction, and the next link asks which new account continues which;
 *  - every other reference is written again under the new key: the fixed
 *    ones of manual and imported accounts as they were, the rest as
 *    `DETACHED_REF`.
 * Everything else (transactions, goals, budgets, chats, investments) is not
 * encrypted with the data key and stays as it is.
 *
 * They are signed out everywhere and choose their own PIN on the next unlock
 * (`must_change_pin`), since the owner knows this one.
 */
export type ResetOutcome = "reset" | "notFound" | "changed";

type RequisitionRow = { id: number; provider: string; reference: string };

/** A requisition's reference and status once its old reference is gone. */
function afterReset(r: RequisitionRow, dataKey: Buffer) {
  const imported = r.reference === IMPORTED_REFERENCE;
  const manual = r.provider === "manual" && r.reference === MANUAL_REFERENCE;
  const bank = !imported && (r.provider === "gocardless" || r.provider === "truelayer");
  const ref = imported ? IMPORTED_REFERENCE : manual ? MANUAL_REFERENCE : DETACHED_REF;
  return {
    providerRequisitionId: encryptField(ref, dataKey, FIELD.requisitionRef),
    ...(bank ? { status: "revoked" as const } : {}),
  };
}

export async function resetPersonPin(opts: {
  ownerId: number;
  targetId: number;
  pin: string;
}): Promise<ResetOutcome> {
  const isMember = and(
    eq(users.id, opts.targetId),
    eq(users.role, "member"),
    isNotNull(users.pinHash),
    eq(users.isGuest, false),
  );
  const [target] = await db
    .select({ id: users.id, pinHash: users.pinHash })
    .from(users)
    .where(isMember)
    .limit(1);
  if (!target?.pinHash) return "notFound";
  const userId = target.id;

  // Sign them out first, so no request of theirs writes a row under the old
  // key while this reads their rows. (The batch revokes again, for any
  // session opened in between.)
  await db.delete(sessions).where(eq(sessions.userId, userId));

  const [reqRows, accRows] = await Promise.all([
    db
      .select({
        id: requisitions.id,
        provider: requisitions.provider,
        reference: requisitions.reference,
      })
      .from(requisitions)
      .where(eq(requisitions.userId, userId)),
    db.select({ id: accounts.id }).from(accounts).where(eq(accounts.userId, userId)),
  ]);

  const pinSalt = generateSalt();
  const encryptionSalt = generateSalt();
  const pinHash = pinVerifier(opts.pin, pinSalt);
  const dataKey = generateDataKey();
  const { kek } = pinKeySource({ id: userId, encryptionSalt, wrappedDek: null }, opts.pin);

  // Every statement after the first applies only if the first did: the PIN
  // is the one this reset set.
  const applied = sql`exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.pinHash} = ${pinHash})`;

  const [updated] = await db.batch([
    db
      .update(users)
      .set({
        pinHash,
        pinSalt,
        encryptionSalt,
        wrappedDek: wrapDataKey(dataKey, kek, userId),
        mustChangePin: true,
        updatedAt: new Date(),
      })
      // Still a member with the PIN this read, and still reset by the owner.
      .where(and(isMember, eq(users.pinHash, target.pinHash), ownerExists(opts.ownerId)))
      .returning({ id: users.id }),
    db.delete(sessions).where(and(eq(sessions.userId, userId), applied)),
    db.delete(providerCredentials).where(and(eq(providerCredentials.userId, userId), applied)),
    db.delete(accountLinkChoices).where(and(eq(accountLinkChoices.userId, userId), applied)),
    ...reqRows.map((r) =>
      db
        .update(requisitions)
        .set(afterReset(r, dataKey))
        .where(and(eq(requisitions.id, r.id), eq(requisitions.userId, userId), applied)),
    ),
    ...accRows.map((a) =>
      db
        .update(accounts)
        .set({
          providerAccountId: encryptField(DETACHED_REF, dataKey, FIELD.accountRef),
          // Keyed with the old data key: it would never match again.
          ibanHash: null,
        })
        .where(and(eq(accounts.id, a.id), eq(accounts.userId, userId), applied)),
    ),
  ]);
  return updated.length > 0 ? "reset" : "changed";
}
