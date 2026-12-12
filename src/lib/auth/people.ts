import "server-only";

import { and, asc, count, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { type UserRole, users } from "@/db/schema";
import { generateDataKey, generateSalt } from "@/lib/crypto";
import type { Locale } from "@/lib/i18n/config";
import { pinKeySource, resolveDataKey } from "./keys";
import { pinVerifier } from "./pin";

/**
 * People on a local (PIN-mode) install. Each person is a `users` row with
 * their own PIN, salts and data key, so their data is scoped and keyed apart
 * exactly like OAuth users'. One of them is the owner (see `users.role`).
 *
 * Nothing here checks the caller: the server actions in `./people-actions.ts`
 * and `./actions.ts` do that before they call in.
 */

/** Most people one install holds: the lock screen stays a short list. */
export const MAX_PEOPLE = 8;

export const PersonNameSchema = z
  .string()
  .transform((s) => s.normalize("NFC").trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "nameRequired")
      .max(40, "nameTooLong")
      // No control or format characters: the name is shown on the lock screen.
      .regex(/^[^\p{Cc}\p{Cf}]+$/u, "nameInvalid"),
  );

export const NewPinSchema = z.string().regex(/^\d{4}$/, "invalidPin");

export interface Person {
  id: number;
  name: string | null;
  role: UserRole;
  mustChangePin: boolean;
}

/** A local person: a non-guest row with a PIN. */
const isPerson = and(isNotNull(users.pinHash), eq(users.isGuest, false));

/** Everyone who can unlock this install, oldest first (the owner usually leads). */
export async function listPeople(): Promise<Person[]> {
  return db
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
      mustChangePin: users.mustChangePin,
    })
    .from(users)
    .where(isPerson)
    .orderBy(asc(users.id));
}

export async function countPeople(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(users).where(isPerson);
  return row?.n ?? 0;
}

/** The person to check a PIN against, or null for an unknown id, a guest or an OAuth row. */
export async function getPersonForUnlock(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), isPerson))
    .limit(1);
  return row ?? null;
}

/** Whether `userId` is this install's owner, read from the database every time. */
export async function isOwner(userId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.role, "owner"), isPerson))
    .limit(1);
  return !!row;
}

/** Whether another person already uses this name (case-insensitive). */
export async function nameTaken(name: string, exceptId?: number): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isPerson, sql`lower(${users.name}) = lower(${name})`));
  return rows.some((r) => r.id !== exceptId);
}

/** SQLite's message for a UNIQUE index violation, as libSQL reports it. */
export function isUniqueViolation(err: unknown): boolean {
  const text = `${(err as { message?: string })?.message ?? ""} ${(err as { cause?: { message?: string } })?.cause?.message ?? ""}`;
  return /UNIQUE constraint failed/i.test(text);
}

export interface NewPerson {
  name: string | null;
  pin: string;
  language: Locale;
  role: UserRole;
  /** True when someone else chose the PIN: they pick their own on first unlock. */
  mustChangePin: boolean;
  currency?: string;
}

/**
 * Create a PIN user with fresh salts and a random data key wrapped under
 * their PIN. Onboarding (the owner) and the owner adding someone both come
 * through here, so the two can't drift. Returns the new id and data key; it
 * opens no session.
 */
export async function provisionPinUser(
  person: NewPerson,
): Promise<{ userId: number; encryptionKey: Buffer }> {
  const pinSalt = generateSalt();
  const encryptionSalt = generateSalt();
  const [inserted] = await db
    .insert(users)
    .values({
      name: person.name,
      role: person.role,
      mustChangePin: person.mustChangePin,
      pinHash: pinVerifier(person.pin, pinSalt),
      pinSalt,
      encryptionSalt,
      language: person.language,
      currency: person.currency ?? "EUR",
      llmProvider: "ollama",
      llmModel: "qwen2.5:14b-instruct-q4_K_M",
    })
    .returning({ id: users.id });
  if (!inserted) throw new Error("insertFailed");

  const encryptionKey = await resolveDataKey({
    ...pinKeySource({ id: inserted.id, encryptionSalt, wrappedDek: null }, person.pin),
    initialKey: generateDataKey,
  });
  return { userId: inserted.id, encryptionKey };
}
