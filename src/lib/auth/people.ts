import "server-only";

import { and, asc, count, eq, isNotNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { type UserRole, users } from "@/db/schema";
import { generateDataKey, generateSalt, wrapDataKey } from "@/lib/crypto";
import type { Locale } from "@/lib/i18n/config";
import { pinKeySource } from "./keys";
import { normalizePersonName, PERSON_NAME_MAX } from "./person-name";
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
  .transform(normalizePersonName)
  .pipe(
    z
      .string()
      .min(1, "nameRequired")
      .max(PERSON_NAME_MAX, "nameTooLong")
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

/**
 * SQL conditions for writes that must still be allowed when they commit, not
 * just when the request checked: `userId` is the owner, or a member, and how
 * many people there are.
 */
export const ownerExists = (userId: number): SQL =>
  sql`exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.role} = 'owner' and ${isPerson})`;
export const memberExists = (userId: number): SQL =>
  sql`exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.role} = 'member' and ${isPerson})`;
export const peopleCount: SQL = sql`(select count(*) from ${users} where ${isPerson})`;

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

/**
 * What makes two names the same person's: case and Unicode form are ignored,
 * accents are not. Stored in `users.name_key`, whose unique index settles a
 * race; SQLite's own `lower()` folds ASCII only, so it would tell "María" and
 * "MARÍA" apart. JavaScript has no full case folding, so lower, upper and
 * lower again: the round trip through upper case turns "ß" and "ẞ" alike into
 * "ss", and the first lower case gives "ẞ" its "ß" (`toUpperCase` keeps "ẞ").
 */
export function personNameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().toUpperCase().toLowerCase().normalize("NFC");
}

/**
 * Whether another person already uses this name. Compares the names rather
 * than `name_key`, which is NULL for someone named before it existed.
 */
export async function nameTaken(name: string, exceptId?: number): Promise<boolean> {
  const key = personNameKey(name);
  const people = await listPeople();
  return people.some((p) => p.id !== exceptId && p.name !== null && personNameKey(p.name) === key);
}

/**
 * SQLite's message for a UNIQUE index violation, as libSQL reports it;
 * optionally only for one `table.column`.
 */
export function isUniqueViolation(err: unknown, column?: string): boolean {
  const text = `${(err as { message?: string })?.message ?? ""} ${(err as { cause?: { message?: string } })?.cause?.message ?? ""}`;
  return text.includes(`UNIQUE constraint failed${column ? `: ${column}` : ""}`);
}

interface NewPersonFields {
  name: string | null;
  pin: string;
  language: Locale;
  /** True when someone else chose the PIN: they pick their own on first unlock. */
  mustChangePin: boolean;
  currency?: string;
}

/**
 * Who may be created, checked by the insert itself:
 *  - the owner, on a first run: only while the install has no users at all;
 *  - a member: only while `addedBy` is still the owner and there is room.
 */
export type NewPerson = NewPersonFields & ({ role: "owner" } | { role: "member"; addedBy: number });

/** Tries at an id before giving up; each lost one means someone else was just added. */
const ID_ATTEMPTS = 5;

/**
 * Create a PIN user with fresh salts and a random data key wrapped under
 * their PIN. Onboarding (the owner) and the owner adding someone both come
 * through here, so the two can't drift. Returns the new id and data key; it
 * opens no session. Null when the person may not be created (see `NewPerson`).
 *
 * One INSERT … SELECT … WHERE writes the row, its wrapped key and the check
 * together: there is never a person without a key, a ninth person, or a member
 * added to an install whose owner just wiped it. The wrapped key is bound to
 * the user's id, so the id is picked first; if someone else got it meanwhile,
 * the next one is tried, even when they were already removed: a request of
 * theirs may still be writing under that id.
 */
export async function provisionPinUser(
  person: NewPerson,
): Promise<{ userId: number; encryptionKey: Buffer } | null> {
  const pinSalt = generateSalt();
  const encryptionSalt = generateSalt();
  const pinHash = pinVerifier(person.pin, pinSalt);
  const encryptionKey = generateDataKey();
  const { kek } = pinKeySource({ id: 0, encryptionSalt, wrappedDek: null }, person.pin);
  const nameKey = person.name === null ? null : personNameKey(person.name);
  const allowed =
    person.role === "owner"
      ? sql`not exists (select 1 from ${users})`
      : sql`${ownerExists(person.addedBy)} and ${peopleCount} < ${MAX_PEOPLE}`;

  for (let attempt = 1; ; attempt++) {
    const userId = await nextUserId();
    try {
      const inserted = await db.all<{ id: number }>(sql`
        insert into "users" (
          "id", "name", "name_key", "role", "must_change_pin", "pin_hash", "pin_salt",
          "encryption_salt", "wrapped_dek", "language", "currency", "llm_provider", "llm_model"
        )
        select
          ${userId}, ${person.name}, ${nameKey}, ${person.role}, ${person.mustChangePin ? 1 : 0},
          ${pinHash}, ${pinSalt}, ${encryptionSalt}, ${wrapDataKey(encryptionKey, kek, userId)},
          ${person.language}, ${person.currency ?? "EUR"}, 'ollama', 'qwen2.5:14b-instruct-q4_K_M'
        where ${allowed} and ${userId} > ${lastUserId}
        returning "id"`);
      if (inserted.length > 0) return { userId, encryptionKey };
      // Refused for good, or only because the id was used and freed meanwhile?
      if (attempt < ID_ATTEMPTS && (await nextUserId()) !== userId) continue;
      return null;
    } catch (err) {
      if (attempt < ID_ATTEMPTS && isUniqueViolation(err, "users.id")) continue;
      throw err;
    }
  }
}

/** The highest id ever used, removed people's too. */
const lastUserId = sql`max(
  coalesce((select "seq" from "sqlite_sequence" where "name" = 'users'), 0),
  coalesce((select max("id") from "users"), 0)
)`;

/** The id AUTOINCREMENT would give next. */
async function nextUserId(): Promise<number> {
  const [row] = await db.all<{ id: number }>(sql`select 1 + ${lastUserId} as "id"`);
  if (!row) throw new Error("nextUserId");
  return row.id;
}

/**
 * Make `toId` the owner and `fromId` a member, in one batch. Only from the
 * owner, and only to a member who has chosen their own PIN: one whose PIN
 * the owner still knows would hand ownership to whoever knows it. Returns
 * false, changing nothing, when either side no longer holds.
 */
export async function transferOwnership(fromId: number, toId: number): Promise<boolean> {
  const eligible = sql`exists (select 1 from ${users} where ${users.id} = ${toId} and ${users.role} = 'member' and ${users.mustChangePin} = 0 and ${isPerson})`;
  const at = new Date();
  const [, promoted] = await db.batch([
    db
      .update(users)
      .set({ role: "member", updatedAt: at })
      .where(and(eq(users.id, fromId), eq(users.role, "owner"), isPerson, eligible)),
    // After the step above there is no owner, exactly when it applied.
    db
      .update(users)
      .set({ role: "owner", updatedAt: at })
      .where(
        and(
          eq(users.id, toId),
          eq(users.role, "member"),
          eq(users.mustChangePin, false),
          isPerson,
          sql`not exists (select 1 from ${users} where ${users.role} = 'owner')`,
        ),
      )
      .returning({ id: users.id }),
  ]);
  return promoted.length > 0;
}
