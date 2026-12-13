import "server-only";

import { and, eq, inArray, isNotNull, not, sql } from "drizzle-orm";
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
 *    and the person links the bank again. Only here: the id needed to end the
 *    consent at the provider is lost too, so it runs out on its own date.
 *    Their accounts stay, with every transaction, and the next link asks
 *    which new account continues which;
 *  - every other reference is written again under the new key: the fixed
 *    ones of manual and imported accounts as they were, the rest as
 *    `DETACHED_REF`.
 * Everything else (transactions, goals, budgets, chats, investments) is not
 * encrypted with the data key and stays as it is.
 *
 * It is all one batch: refused, it changes nothing, their sessions included.
 * A request of theirs that was already running keeps the old key in memory.
 * Choosing a PIN with it is refused (`chooseOwnPinAction`), and a row it
 * still writes can't be read, which counts as detached: the next import of
 * that statement takes the account over, a bank is linked again, and a
 * provider key is entered again.
 *
 * They are signed out everywhere and choose their own PIN on the next unlock
 * (`must_change_pin`), since the owner knows this one.
 */
export type ResetOutcome = "reset" | "notFound" | "changed";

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

  const pinSalt = generateSalt();
  const encryptionSalt = generateSalt();
  const pinHash = pinVerifier(opts.pin, pinSalt);
  const dataKey = generateDataKey();
  const { kek } = pinKeySource({ id: userId, encryptionSalt, wrappedDek: null }, opts.pin);

  const ref = (value: string) => encryptField(value, dataKey, FIELD.requisitionRef);
  const theirs = eq(requisitions.userId, userId);
  const isImported = eq(requisitions.reference, IMPORTED_REFERENCE);
  const isManual = sql`(${requisitions.provider} = 'manual' and ${requisitions.reference} = ${MANUAL_REFERENCE})`;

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
    // By condition, not from a list read earlier: a row one of their requests
    // writes until this commits is rewritten too. Rows share a ciphertext only
    // where they hold the same fixed word.
    db
      .update(requisitions)
      .set({ providerRequisitionId: ref(IMPORTED_REFERENCE) })
      .where(and(theirs, isImported, applied)),
    db
      .update(requisitions)
      .set({ providerRequisitionId: ref(MANUAL_REFERENCE) })
      .where(and(theirs, isManual, applied)),
    db
      .update(requisitions)
      .set({ providerRequisitionId: ref(DETACHED_REF) })
      .where(and(theirs, not(isImported), not(isManual), applied)),
    db
      .update(requisitions)
      .set({ status: "revoked" })
      .where(
        and(
          theirs,
          inArray(requisitions.provider, ["gocardless", "truelayer"]),
          not(isImported),
          applied,
        ),
      ),
    db
      .update(accounts)
      .set({
        providerAccountId: encryptField(DETACHED_REF, dataKey, FIELD.accountRef),
        // Keyed with the old data key: it would never match again.
        ibanHash: null,
      })
      .where(and(eq(accounts.userId, userId), applied)),
  ]);
  return updated.length > 0 ? "reset" : "changed";
}
