import "server-only";

import { type SQL, sql } from "drizzle-orm";
import { encryptField, type FIELD } from "@/lib/crypto";
import type { SessionData } from "./session";

/** A person's data key with the salt stored next to it, read together. */
export type KeyHolder = Pick<SessionData, "userId" | "encryptionKey" | "keySalt">;

/**
 * `encryptField` for a write that must not land once the key was replaced. A
 * PIN reset (`reset-pin.ts`) gives the person a new data key and salt, and a
 * request already running still holds the old ones. The value is NULL by the
 * time the statement runs if the salt changed, and the column (NOT
 * NULL, and listed in `removed.ts`) refuses it. `isRemovedPerson` recognises that
 * error: for the request it is the same, its session is gone.
 */
export function encryptWhileCurrent(
  value: string,
  holder: KeyHolder,
  field: (typeof FIELD)[keyof typeof FIELD],
): SQL<string> {
  const encrypted = encryptField(value, holder.encryptionKey, field);
  return sql<string>`(select ${encrypted} from "users" where "users"."id" = ${holder.userId} and "users"."encryption_salt" = ${holder.keySalt})`;
}
