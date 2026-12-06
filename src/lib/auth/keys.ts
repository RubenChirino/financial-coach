import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import {
  CryptoError,
  deriveEncryptionKey,
  deriveOAuthEncryptionKey,
  deriveOAuthKek,
  derivePinKek,
  unwrapDataKey,
  wrapDataKey,
} from "@/lib/crypto";
import { appSecrets } from "./app-keys";

/**
 * Data-key resolution (envelope encryption).
 *
 * Every user's columns are encrypted with one data key (DEK). It is stored
 * only wrapped, in `users.wrapped_dek`, under a key-encryption key (KEK):
 *  - PIN mode: `derivePinKek(pin, APP_SECRET, encryption_salt)` (scrypt);
 *  - OAuth mode and guests: `deriveOAuthKek(APP_SECRET, encryption_salt)` (HKDF).
 *
 * States of `wrapped_dek`:
 *  - set: unwrap it. A failure is an error (`CryptoError`) — never a fallback
 *    to the legacy derivation, which would hand out a key that decrypts nothing.
 *  - NULL (users from before envelope encryption): the DEK *is* the key the
 *    legacy derivation yields, so existing ciphertext and open sessions stay
 *    valid. The first successful unlock wraps it and stores it with
 *    `UPDATE … WHERE wrapped_dek IS NULL`; a concurrent first wrap loses that
 *    race and unwraps what the winner stored, so every caller converges.
 *
 * New users and guests get a random DEK at creation (`initialKey` below).
 *
 * APP_SECRET rotation: a wrapped DEK that only opens under APP_SECRET_PREVIOUS
 * is re-wrapped under the current APP_SECRET on the user's next unlock (PIN)
 * or request (OAuth). Users whose `wrapped_dek` is still NULL derive their key
 * from the current APP_SECRET, so they must be wrapped before a rotation (the
 * preflight check in docs/pqc-readiness.md).
 */

export interface KeySource {
  userId: number;
  wrappedDek: string | null;
  /** Wraps / unwraps this user's DEK. */
  kek: Buffer;
  /**
   * KEKs under APP_SECRET_PREVIOUS, tried only when `kek` fails (APP_SECRET
   * rotation). Lazy: the PIN KEK costs one scrypt.
   */
  previousKeks?: () => Buffer[];
  /** The DEK to adopt while `wrappedDek` is NULL: the legacy key, or a random one. */
  initialKey: () => Buffer;
}

interface Unwrapped {
  dek: Buffer;
  /** True when only a previous APP_SECRET's KEK opened it: re-wrap under `kek`. */
  stale: boolean;
}

function unwrapWithRotation(source: KeySource, wrapped: string): Unwrapped {
  try {
    return { dek: unwrapDataKey(wrapped, source.kek, source.userId), stale: false };
  } catch (err) {
    if (!(err instanceof CryptoError)) throw err;
    for (const kek of source.previousKeks?.() ?? []) {
      try {
        return { dek: unwrapDataKey(wrapped, kek, source.userId), stale: true };
      } catch (inner) {
        if (!(inner instanceof CryptoError)) throw inner;
      }
    }
    throw err;
  }
}

/** The DEK without writing anything: unwrap it, or the initial key while unwrapped. */
export function readDataKey(source: KeySource): Buffer {
  if (source.wrappedDek) return unwrapWithRotation(source, source.wrappedDek).dek;
  return source.initialKey();
}

/**
 * The DEK, wrapping and storing it first if the user has none stored yet.
 * Throws `CryptoError` when a stored key does not unwrap.
 */
export async function resolveDataKey(source: KeySource): Promise<Buffer> {
  if (source.wrappedDek) {
    const { dek, stale } = unwrapWithRotation(source, source.wrappedDek);
    if (stale) {
      // Opened with the previous APP_SECRET: store it under the current one.
      // Guarded on the old value, so a concurrent PIN change is never undone.
      await db
        .update(users)
        .set({ wrappedDek: wrapDataKey(dek, source.kek, source.userId) })
        .where(and(eq(users.id, source.userId), eq(users.wrappedDek, source.wrappedDek)));
    }
    return dek;
  }

  const dek = source.initialKey();
  const stored = await db
    .update(users)
    .set({ wrappedDek: wrapDataKey(dek, source.kek, source.userId) })
    .where(and(eq(users.id, source.userId), isNull(users.wrappedDek)))
    .returning({ id: users.id });
  if (stored.length > 0) return dek;

  // Another request stored a key first: use that one.
  const [row] = await db
    .select({ wrappedDek: users.wrappedDek })
    .from(users)
    .where(eq(users.id, source.userId))
    .limit(1);
  if (!row?.wrappedDek) throw new CryptoError("data key missing");
  return unwrapDataKey(row.wrappedDek, source.kek, source.userId);
}

interface KeyedUser {
  id: number;
  encryptionSalt: string;
  wrappedDek: string | null;
}

/** Key source for a PIN-mode user, given the PIN they just proved. */
export function pinKeySource(user: KeyedUser, pin: string): KeySource {
  const [current, ...previous] = appSecrets() as [string, ...string[]];
  return {
    userId: user.id,
    wrappedDek: user.wrappedDek,
    kek: derivePinKek(pin, current, user.encryptionSalt),
    previousKeks: () => previous.map((s) => derivePinKek(pin, s, user.encryptionSalt)),
    initialKey: () => deriveEncryptionKey(pin, current, user.encryptionSalt),
  };
}

/** Key source for an OAuth-mode user or a guest. */
export function oauthKeySource(user: KeyedUser): KeySource {
  const [current, ...previous] = appSecrets() as [string, ...string[]];
  return {
    userId: user.id,
    wrappedDek: user.wrappedDek,
    kek: deriveOAuthKek(current, user.encryptionSalt),
    previousKeks: () => previous.map((s) => deriveOAuthKek(s, user.encryptionSalt)),
    initialKey: () => deriveOAuthEncryptionKey(current, user.encryptionSalt),
  };
}
