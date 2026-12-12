import "server-only";

import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { checkAttempt, recordFailure, recordSuccess } from "@/lib/security/rate-limit";
import { checkPin } from "./pin";

const PinDigits = z.string().regex(/^\d{4}$/);

/**
 * Re-check a signed-in person's own PIN before something destructive
 * (removing a person, wiping data, changing the PIN). It has its own backoff
 * bucket per person, so a left-open session can't be used to grind the PIN.
 * Returns an error code, or null when the PIN is right.
 */
export async function confirmOwnPin(userId: number, pin: string): Promise<string | null> {
  const bucket = `pin-confirm:${userId}`;
  if (!checkAttempt(bucket).allowed) return "lockedOut";
  if (!PinDigits.safeParse(pin).success) return "invalidPin";

  const [user] = await db
    .select({ pinHash: users.pinHash, pinSalt: users.pinSalt })
    .from(users)
    .where(and(eq(users.id, userId), isNotNull(users.pinHash)))
    .limit(1);
  if (!user?.pinHash || !user.pinSalt) return "pinNotConfigured";

  if (!checkPin(pin, user.pinSalt, user.pinHash).ok) {
    recordFailure(bucket);
    return "wrongPin";
  }
  recordSuccess(bucket);
  return null;
}
