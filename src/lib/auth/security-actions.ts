"use server";

import { and, eq, type SQL } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { CryptoError, derivePinKek, generateSalt, wrapDataKey } from "@/lib/crypto";
import { env } from "@/lib/env";
import { SESSION_COOKIE } from "./constants";
import { pinKeySource, readDataKey } from "./keys";
import { getPersonForUnlock, isOwner } from "./people";
import { checkPin, pinVerifier } from "./pin";
import { confirmOwnPin } from "./pin-confirm";
import {
  getCurrentSession,
  getUnlockedSession,
  revokeOtherSessionsIfPinHash,
  sessionIsOpen,
} from "./session";
import { getUser } from "./user";
import { deletePerson, wipeLocalInstallation } from "./wipe";

const PinDigits = z.string().regex(/^\d{4}$/, "invalidPin");

export interface SecurityActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Whether the form was rendered for this person (`profileId`). All tabs share
 * one session cookie, so a form left open in another tab would otherwise act
 * on whoever signed in since; the PIN alone doesn't stop it, two people may
 * have the same one.
 */
function madeFor(formData: FormData, userId: number): boolean {
  return formData.get("profileId") === String(userId);
}

/**
 * Change the PIN without touching any ciphertext (envelope encryption, see
 * `./keys.ts`): the data key stays the same and is only re-wrapped under the
 * new PIN's KEK, so bank links and every encrypted column stay readable.
 *
 * Flow:
 *   1. Verify the current PIN against the stored hash.
 *   2. Unwrap the data key with the current PIN's KEK (a legacy user's data
 *      key is the one derived from the current PIN).
 *   3. One batch: set the new PIN hash, salt and wrapped key — guarded by the
 *      old PIN hash — then end this user's other sessions. That statement is
 *      guarded by the new hash, so if a concurrent change won, nothing in the
 *      batch applies.
 */
export async function changePinAction(formData: FormData): Promise<SecurityActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "notAuthenticated" };
  // PIN-mode only: OAuth users have no PIN, and a guest never writes.
  if (env().AUTH_MODE === "oauth" || session.isGuest) {
    return { ok: false, error: "notAvailable" };
  }
  if (!madeFor(formData, session.userId)) return { ok: false, error: "notAuthenticated" };

  const currentPin = String(formData.get("currentPin") ?? "");
  const newPin = String(formData.get("newPin") ?? "");
  const confirmPin = String(formData.get("confirmPin") ?? "");

  if (!PinDigits.safeParse(currentPin).success) return { ok: false, error: "invalidPin" };
  if (!PinDigits.safeParse(newPin).success) return { ok: false, error: "invalidNewPin" };
  if (newPin !== confirmPin) return { ok: false, error: "mismatch" };
  if (currentPin === newPin) return { ok: false, error: "samePin" };

  const user = await getUser();
  if (!user) return { ok: false, error: "notAuthenticated" };

  // OAuth users don't have a PIN to change. This action is only wired into
  // the PIN settings UI which is hidden in oauth mode, but be defensive in
  // case it's ever called directly.
  if (!user.pinHash || !user.pinSalt) {
    return { ok: false, error: "pinNotConfigured" };
  }

  const pinError = await confirmOwnPin(user.id, currentPin);
  if (pinError) return { ok: false, error: pinError };

  let dataKey: Buffer;
  try {
    dataKey = readDataKey(pinKeySource(user, currentPin));
  } catch (err) {
    if (!(err instanceof CryptoError)) throw err;
    console.error("data key unavailable for user", user.id, err.message);
    return { ok: false, error: "keyUnavailable" };
  }

  const changed = await storeNewPin(
    { id: user.id, encryptionSalt: user.encryptionSalt, pinHash: user.pinHash },
    dataKey,
    newPin,
  );
  // The PIN changed between verification and the batch: nothing applied.
  if (!changed) return { ok: false, error: "wrongPin" };

  revalidatePath("/settings");
  return { ok: true };
}

/**
 * Store a new PIN for `user`: new salt and verifier, the same data key
 * re-wrapped under the new PIN's KEK, `must_change_pin` cleared, and every
 * other session of this user ended. One batch, guarded on the old verifier
 * (and `stillValid`, when given): if a concurrent change won, nothing applies
 * and this returns false.
 *
 * The session making the change keeps its token, so the response sets no
 * cookie: one that did could arrive after someone else signed in from another
 * tab and replace their session with this one.
 */
async function storeNewPin(
  user: { id: number; encryptionSalt: string; pinHash: string },
  dataKey: Buffer,
  newPin: string,
  stillValid?: SQL,
): Promise<boolean> {
  const newPinSalt = generateSalt();
  const newPinHash = pinVerifier(newPin, newPinSalt);
  const wrappedDek = wrapDataKey(
    dataKey,
    derivePinKek(newPin, env().APP_SECRET, user.encryptionSalt),
    user.id,
  );
  const keep = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!keep) return false;
  const [changed] = await db.batch([
    db
      .update(users)
      .set({
        pinHash: newPinHash,
        pinSalt: newPinSalt,
        wrappedDek,
        mustChangePin: false,
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, user.id), eq(users.pinHash, user.pinHash), stillValid))
      .returning({ id: users.id }),
    revokeOtherSessionsIfPinHash(user.id, keep, newPinHash),
  ]);
  return changed.length > 0;
}

/**
 * First unlock after the owner chose this person's PIN (adding them or
 * resetting it): they choose their own. The session they just opened with
 * that PIN proves it, and its data key is re-wrapped under the new PIN, so
 * the owner's PIN for them stops working. Only while `must_change_pin` is set,
 * when that session opens nothing but this (`getUnlockedSession`). The form
 * names whose PIN it is (`profileId`): one left open in another tab must not
 * set the PIN of whoever signed in since.
 */
export async function chooseOwnPinAction(formData: FormData): Promise<SecurityActionResult> {
  if (env().AUTH_MODE === "oauth") return { ok: false, error: "notAvailable" };
  const session = await getUnlockedSession();
  if (!session?.tokenHash || !madeFor(formData, session.userId)) {
    return { ok: false, error: "notAuthenticated" };
  }

  const newPin = String(formData.get("newPin") ?? "");
  if (!PinDigits.safeParse(newPin).success) return { ok: false, error: "invalidNewPin" };
  if (newPin !== String(formData.get("confirmPin") ?? "")) return { ok: false, error: "mismatch" };

  const user = await getPersonForUnlock(session.userId);
  if (!user?.pinHash || !user.pinSalt) return { ok: false, error: "pinNotConfigured" };
  if (!user.mustChangePin) return { ok: false, error: "notAvailable" };
  // Choosing the PIN they were given would leave the owner knowing it.
  if (checkPin(newPin, user.pinSalt, user.pinHash).ok) return { ok: false, error: "samePin" };

  const changed = await storeNewPin(
    { id: user.id, encryptionSalt: user.encryptionSalt, pinHash: user.pinHash },
    session.encryptionKey,
    newPin,
    // The key comes from the session, the verifier was read after it. If the
    // owner reset the PIN in between, that session is gone and its key is the
    // old one: storing it would undo the reset's.
    sessionIsOpen(session.tokenHash),
  );
  // Either way this session is over: they unlock again.
  if (!changed) return { ok: false, error: "notAuthenticated" };

  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Nuclear "wipe this install" action — the owner's.
 *
 * Requires the owner's PIN as a confirmation gate. Deletes every person's
 * data, every person and every session (`wipeLocalInstallation`), clears the
 * session cookie and redirects to /onboarding.
 *
 * LOCAL (PIN) MODE AND OWNER ONLY. The wipe issues unscoped `DELETE FROM
 * <table>` statements — right for the owner of a self-hosted install, where
 * the people on it are the database, catastrophic on a shared oauth
 * deployment where it would erase every other user's financial history. The
 * PIN check alone is not a sufficient guard: it only holds while no
 * PIN-bearing row can exist in an oauth database, which a local→hosted
 * migration would break. Gate on the mode, exactly like `/api/backup` and
 * `/api/backup/restore`, and on the owner role. A member deletes only their
 * own profile (`deleteMyProfileAction`).
 */
export async function deleteAllDataAction(formData: FormData): Promise<SecurityActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "notAuthenticated" };
  if (env().AUTH_MODE === "oauth" || session.isGuest) {
    return { ok: false, error: "notAvailable" };
  }
  if (!madeFor(formData, session.userId)) return { ok: false, error: "notAuthenticated" };
  if (!(await isOwner(session.userId))) return { ok: false, error: "ownerOnly" };

  const pinError = await confirmOwnPin(session.userId, String(formData.get("pin") ?? ""));
  if (pinError) return { ok: false, error: pinError };

  // No longer the owner by the time it ran: nothing was deleted. Every session
  // is gone with it; the cookie stays (see `setSessionCookie`).
  if (!(await wipeLocalInstallation(session.userId))) return { ok: false, error: "ownerOnly" };

  redirect("/onboarding");
}

/**
 * Delete my own profile: all my data, my user row and my sessions
 * (`deletePerson`). Other people are untouched. The owner can do this only when
 * they are the only person left (then it is the install wipe); with others
 * on the install they hand over ownership first.
 */
export async function deleteMyProfileAction(formData: FormData): Promise<SecurityActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "notAuthenticated" };
  if (env().AUTH_MODE === "oauth" || session.isGuest) {
    return { ok: false, error: "notAvailable" };
  }
  if (!madeFor(formData, session.userId)) return { ok: false, error: "notAuthenticated" };

  const pinError = await confirmOwnPin(session.userId, String(formData.get("pin") ?? ""));
  if (pinError) return { ok: false, error: pinError };

  if (await isOwner(session.userId)) {
    // The wipe itself checks that they are alone, so someone added at the
    // last moment is never wiped with them.
    if (!(await wipeLocalInstallation(session.userId, { onlyPerson: true }))) {
      const stillOwner = await isOwner(session.userId);
      return { ok: false, error: stillOwner ? "transferOwnershipFirst" : "notAuthenticated" };
    }
    redirect("/onboarding");
  }

  // Made the owner since the check above (or already removed): nothing was deleted.
  if (!(await deletePerson(session.userId))) {
    const nowOwner = await isOwner(session.userId);
    return { ok: false, error: nowOwner ? "transferOwnershipFirst" : "notAuthenticated" };
  }
  // Their sessions went with them. The cookie stays (see `setSessionCookie`): a
  // response that cleared it could sign out someone who signed in since.
  redirect("/lock");
}
