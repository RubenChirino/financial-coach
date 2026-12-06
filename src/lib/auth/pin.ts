import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { hashPin, type PinCheck, verifyPin } from "@/lib/crypto";
import { appSubkeys, currentAppSubkey } from "./app-keys";

/**
 * PIN verifiers peppered with an APP_SECRET subkey (see `hashPin` in
 * `@/lib/crypto`): the database or a backup alone can't be used to guess the
 * PIN offline.
 */

/** The verifier to store for a new PIN. */
export function pinVerifier(pin: string, salt: string): string {
  return hashPin(pin, salt, currentAppSubkey("pin-pepper"));
}

/** Check a PIN against the stored verifier (current pepper, then a previous one). */
export function checkPin(pin: string, salt: string, stored: string): PinCheck {
  return verifyPin(pin, salt, stored, appSubkeys("pin-pepper"));
}

/**
 * After a successful check that asked for an upgrade, store the current
 * verifier. Guarded on the old value: if the PIN changed meanwhile, nothing
 * is written.
 */
export async function upgradePinVerifier(
  userId: number,
  pin: string,
  salt: string,
  oldVerifier: string,
): Promise<void> {
  await db
    .update(users)
    .set({ pinHash: pinVerifier(pin, salt) })
    .where(and(eq(users.id, userId), eq(users.pinHash, oldVerifier)));
}
