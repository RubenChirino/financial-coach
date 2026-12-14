import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { and, eq, lt, ne, type SQL, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { db } from "@/db/client";
import { sessions, users } from "@/db/schema";
import {
  CryptoError,
  decryptField,
  deriveKey,
  encryptField,
  generateDataKey,
  generateSalt,
} from "@/lib/crypto";
import { env } from "@/lib/env";
import { INACTIVITY_MS, PERSON_COOKIE, PERSON_HEADER, SESSION_COOKIE } from "./constants";
import { oauthKeySource, resolveDataKey } from "./keys";
import { upgradeLegacyCiphertextsOnce } from "./reencrypt";

export { INACTIVITY_MS, SESSION_COOKIE };

/**
 * Session store — persisted to SQLite.
 *
 * The earlier implementation kept sessions in a process-local `Map`. That
 * works fine in production (one Node process, stable lifetime) but was the
 * root cause of the "enter correct PIN, get bounced back to /lock" bug in
 * dev: Next.js HMR re-evaluates the module, the Map is reset, and the
 * cookie the browser just received becomes orphaned. First post-restart
 * request redirects to /lock → user re-enters PIN → same thing happens on
 * the next HMR trigger.
 *
 * Now we persist session rows in the DB and derive the cookie value from a
 * cryptographically-random token. Security posture:
 *   - The raw token is stored hashed (SHA-256) so DB theft alone doesn't
 *     yield a usable cookie.
 *   - The session's data key (the user's DEK, see `./keys.ts`) is wrapped
 *     with an APP_SECRET-derived key, so unwrapping requires knowledge of
 *     APP_SECRET (which lives in `.env`, outside the DB).
 *   - Inactivity expiry still applies (INACTIVITY_MS); stale rows are
 *     deleted on access and can be pruned on sign-out.
 *
 * Threat model note: this is no weaker than the in-memory version for the
 * "stolen laptop" case — anyone with both the DB and .env already had the
 * ability to read ciphertext via `deriveEncryptionKey(PIN,...)` if they
 * could also guess the PIN. What we explicitly don't protect against is a
 * leak of DB + APP_SECRET to a remote attacker: they can decrypt active
 * sessions' encryption keys. The PIN still gates *creating* new sessions.
 */

export interface SessionData {
  userId: number;
  encryptionKey: Buffer;
  createdAt: number;
  lastActivityAt: number;
  /** The session row this came from; none for an OAuth user, whose session is a JWT. */
  tokenHash?: string;
  /** True for an ephemeral, read-only "try it" guest session (OAuth mode). */
  isGuest?: boolean;
  /**
   * True while the person still has the PIN the owner chose for them. Such a
   * session only lets them choose their own: `getCurrentSession` hides it and
   * `getUnlockedSession` returns it.
   */
  mustChangePin?: boolean;
}

function now(): number {
  return Date.now();
}

/** Thrown by `assertWritable()` when a read-only guest attempts a mutation. */
export class GuestReadOnlyError extends Error {
  constructor() {
    super("guestReadOnly");
    this.name = "GuestReadOnlyError";
  }
}

/** True when the current session is a read-only guest. */
export async function isGuestSession(): Promise<boolean> {
  return !!(await getCurrentSession())?.isGuest;
}

/**
 * Guard for write paths: throws `GuestReadOnlyError` for guest sessions so a
 * read-only guest can never mutate the shared data. Actions that return a
 * result object should prefer `isGuestSession()` + a typed error instead.
 */
export async function assertWritable(): Promise<void> {
  if (await isGuestSession()) throw new GuestReadOnlyError();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

let wrapKeyCache: Buffer | null = null;

/**
 * Key used to wrap per-session encryption keys at rest. Derived once from
 * APP_SECRET + a fixed label so multiple sessions share the same wrapping
 * key — we're not trying to be fancy here, just to avoid plaintext on disk.
 */
function wrapKey(): Buffer {
  if (wrapKeyCache) return wrapKeyCache;
  const { APP_SECRET } = env();
  wrapKeyCache = deriveKey(APP_SECRET, "financial-coach::session-wrap::v1");
  return wrapKeyCache;
}

/**
 * The wrapped key is bound to its own row (the token hash is in the
 * associated data), so it can't be copied into another session row. Rows from
 * before the versioned format are read as legacy until they expire (15 min).
 */
function wrapContext(tokenHash: string): string {
  return `sessions.wrapped_key:${tokenHash}`;
}

function wrapEncryptionKey(ek: Buffer, tokenHash: string): string {
  return encryptField(ek.toString("base64"), wrapKey(), wrapContext(tokenHash));
}

function unwrapEncryptionKey(wrapped: string, tokenHash: string): Buffer | null {
  try {
    const b64 = decryptField(wrapped, wrapKey(), wrapContext(tokenHash));
    return Buffer.from(b64, "base64");
  } catch (err) {
    if (err instanceof CryptoError) return null;
    throw err;
  }
}

function newSession(userId: number, encryptionKey: Buffer) {
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const at = new Date();
  return {
    token,
    values: {
      tokenHash,
      userId,
      wrappedKey: wrapEncryptionKey(encryptionKey, tokenHash),
      createdAt: at,
      lastActivityAt: at,
    },
  };
}

export async function createSession(userId: number, encryptionKey: Buffer): Promise<string> {
  const { token, values } = newSession(userId, encryptionKey);
  await db.insert(sessions).values(values);
  return token;
}

/** True (in SQL) while `pinHash` is still the user's PIN verifier. */
function pinIsCurrent(userId: number, pinHash: string): SQL {
  return sql`exists (select 1 from "users" where "users"."id" = ${userId} and "users"."pin_hash" = ${pinHash})`;
}

/** True (in SQL) while this session is still open: not signed out, revoked or reset away. */
export function sessionIsOpen(tokenHash: string): SQL {
  return sql`exists (select 1 from "sessions" where "sessions"."token_hash" = ${tokenHash})`;
}

/** Insert a session only if `condition` holds when the statement runs. */
function insertSessionIf(values: ReturnType<typeof newSession>["values"], condition: SQL) {
  const at = values.createdAt.getTime();
  return db.run(
    sql`insert into "sessions" ("token_hash", "user_id", "wrapped_key", "created_at", "last_activity_at") select ${values.tokenHash}, ${values.userId}, ${values.wrappedKey}, ${at}, ${at} where ${condition}`,
  );
}

/**
 * Open a session for a PIN that was checked against `pinHash`, only while that
 * is still the stored verifier. A PIN change revokes the sessions it can see;
 * without this guard, an unlock already under way with the old PIN could add
 * one right after. Null when the PIN changed (or the person is gone).
 */
export async function createSessionIfPinHash(
  userId: number,
  encryptionKey: Buffer,
  pinHash: string,
): Promise<string | null> {
  const { token, values } = newSession(userId, encryptionKey);
  const result = await insertSessionIf(values, pinIsCurrent(userId, pinHash));
  return result.rowsAffected > 0 ? token : null;
}

/**
 * Ends every other session of `userId`, keeping `keepToken`'s, and only while
 * `users.pin_hash = pinHash`. Batched after the guarded update that sets that
 * hash, it applies exactly when the update did, so a PIN change that lost a
 * race changes nothing at all.
 *
 * The session that made the change stays as it is, cookie included: its data
 * key is still the person's, and a response that set a new cookie could land
 * after someone else signed in from another tab and replace their session.
 */
export function revokeOtherSessionsIfPinHash(userId: number, keepToken: string, pinHash: string) {
  return db
    .delete(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        ne(sessions.tokenHash, hashToken(keepToken)),
        pinIsCurrent(userId, pinHash),
      ),
    );
}

/** `last_activity_at` is rewritten only when older than this. */
export const ACTIVITY_WRITE_EVERY_MS = 60_000;

export async function getSessionByToken(token: string | undefined): Promise<SessionData | null> {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const [found] = await db
    .select({ session: sessions, mustChangePin: users.mustChangePin })
    .from(sessions)
    .leftJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);
  if (!found) return null;
  const row = found.session;

  const lastActivity = row.lastActivityAt.getTime();
  if (now() - lastActivity > INACTIVITY_MS) {
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    return null;
  }

  const encryptionKey = unwrapEncryptionKey(row.wrappedKey, tokenHash);
  if (!encryptionKey) {
    // APP_SECRET rotated or row corrupted — kill the session so the user
    // re-authenticates with a fresh wrapping.
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    return null;
  }

  // Slide the inactivity window — but write only when the stored value is
  // more than a minute old: the expiry is 15 minutes, so a minute of slack
  // changes nothing, and most requests skip a write.
  let activityAt = lastActivity;
  if (now() - lastActivity > ACTIVITY_WRITE_EVERY_MS) {
    activityAt = now();
    await db
      .update(sessions)
      .set({ lastActivityAt: new Date(activityAt) })
      .where(eq(sessions.tokenHash, tokenHash));
  }

  return {
    userId: row.userId,
    encryptionKey,
    createdAt: row.createdAt.getTime(),
    lastActivityAt: activityAt,
    tokenHash,
    ...(found.mustChangePin ? { mustChangePin: true } : {}),
  };
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

export async function destroyAllSessions(): Promise<void> {
  await db.delete(sessions);
}

/**
 * Sign this browser in as `userId`. The session cookie is the credential; the
 * person cookie only tells the page's scripts who that is (`PERSON_COOKIE`).
 *
 * Nothing on a local install clears these cookies: ending a session deletes
 * its row, which leaves the cookie pointing at nothing. A response that
 * cleared them could arrive after someone else signed in from another tab
 * and sign them out too.
 */
export async function setSessionCookie(token: string, userId: number): Promise<void> {
  const store = await cookies();
  const options = {
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24,
    path: "/",
  } as const;
  store.set(SESSION_COOKIE, token, { ...options, httpOnly: true });
  store.set(PERSON_COOKIE, String(userId), { ...options, httpOnly: false });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

/** Cookie without `maxAge` → a session cookie the browser drops when it closes. */
async function setEphemeralSessionCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}

const GUEST_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Start an ephemeral, read-only guest session (OAuth mode "try it" flow).
 *
 * Creates a throwaway `users` row (`isGuest = true`) and a DB session, then
 * sets a session-only cookie so the access disappears when the browser closes.
 * Guests can't write (see `assertWritable`), so the row never accumulates data;
 * stale guest rows are best-effort purged on each new guest. Returns nothing —
 * the caller redirects into the app.
 */
export async function enterGuestMode(): Promise<void> {
  await purgeStaleGuests();

  const encryptionSalt = generateSalt();
  const inserted = await db
    .insert(users)
    .values({ encryptionSalt, isGuest: true, name: "Guest" })
    .returning({ id: users.id });
  const userId = inserted[0]!.id;

  // A guest gets a random data key, wrapped under the OAuth KEK.
  const key = await resolveDataKey({
    ...oauthKeySource({ id: userId, encryptionSalt, wrappedDek: null }),
    initialKey: generateDataKey,
  });
  const token = await createSession(userId, key);
  await setEphemeralSessionCookie(token);
}

/** Delete guest accounts (and, via cascade, their sessions) older than the TTL. */
async function purgeStaleGuests(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - GUEST_TTL_MS);
    await db.delete(users).where(and(eq(users.isGuest, true), lt(users.createdAt, cutoff)));
  } catch (err) {
    console.warn("guest purge failed", err);
  }
}

/**
 * The local (PIN-mode) session for this request, even while the person still
 * has to replace the PIN the owner chose for them. Only for the step where
 * they do that (`chooseOwnPinAction` and its page); everything else uses
 * `getCurrentSession`, which treats them as signed out until then. Always null
 * in OAuth mode.
 */
export const getUnlockedSession = cache(async (): Promise<SessionData | null> => {
  if (env().AUTH_MODE === "oauth") return null;
  const store = await cookies();
  const session = await getSessionByToken(store.get(SESSION_COOKIE)?.value);
  if (!session || !(await renderedFor(session.userId))) return null;
  return session;
});

/**
 * Whether this request comes from a page rendered for `userId`. All tabs share
 * one session cookie: after someone else signs in, a tab still showing the
 * previous person sends their session. Its requests name the person it was
 * rendered for (`PERSON_HEADER`, see `./person-guard.ts`), and such a request
 * has no session at all, so nothing it asks lands on the wrong person. A
 * request without the header (a navigation, a server render) has no page to
 * check; the proxy refuses a write without it.
 */
async function renderedFor(userId: number): Promise<boolean> {
  const claimed = (await headers()).get(PERSON_HEADER);
  return claimed === null || claimed === String(userId);
}

/**
 * The session for the current request, resolved once per server render:
 * React's `cache()` memoizes it for the request (the page, the shell and every
 * helper they call share one lookup). Outside a render — route handlers,
 * tests — it simply runs each time. No request reads the session after
 * changing it (sign-in, lock and guest mode redirect), so a memo never hands
 * back a stale one.
 *
 * A person who still has the PIN the owner chose has no session here: the
 * owner knows that PIN, so it opens nothing until they choose their own (see
 * `getUnlockedSession`). Enforced here so pages, actions and API routes all
 * get it.
 */
export const getCurrentSession = cache(async (): Promise<SessionData | null> => {
  // OAuth mode: defer to Auth.js's JWT session. The userId travels on the
  // token; we derive the encryption key on-demand from APP_SECRET + the
  // user's stored encryptionSalt (no PIN, no DB session row).
  if (env().AUTH_MODE === "oauth") {
    const oauth = await getOAuthSession();
    if (oauth) return oauth;
    // No OAuth session — fall back to a guest session. In OAuth mode the
    // SESSION_COOKIE is only ever set by "Go as Guest", so any session found
    // here is a guest.
    const store = await cookies();
    const guest = await getSessionByToken(store.get(SESSION_COOKIE)?.value);
    return guest ? { ...guest, isGuest: true } : null;
  }
  const session = await getUnlockedSession();
  return session?.mustChangePin ? null : session;
});

/**
 * OAuth-mode equivalent of `getSessionByToken`. Reads Auth.js's JWT-decoded
 * session, loads the user's salt and wrapped data key, unwraps it under the
 * OAuth KEK (HKDF over APP_SECRET — no per-request scrypt), and returns a
 * `SessionData` shaped identically to the PIN-mode path so downstream callers
 * (server actions, API routes, pages) don't need to branch. A legacy user's
 * key is wrapped on their first request (see `./keys.ts`).
 *
 * Returns null when:
 *   - no Auth.js session cookie / unauthenticated
 *   - the JWT carries no `userId` (shouldn't happen if signIn callback ran)
 *   - the referenced user row was deleted between JWT issue and now
 *   - the stored data key does not unwrap (fail closed: no fallback key)
 */
async function getOAuthSession(): Promise<SessionData | null> {
  // Lazy import: the oauth-config module triggers Auth.js initialization and
  // requires AUTH_SECRET + provider creds. Importing it at module top would
  // crash local-mode boot.
  const { auth } = await import("./oauth-config");
  const authSession = await auth();
  const userId = authSession?.user?.userId;
  if (typeof userId !== "number") return null;

  const row = await db
    .select({ encryptionSalt: users.encryptionSalt, wrappedDek: users.wrappedDek })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const userRow = row[0];
  if (!userRow) return null;

  let encryptionKey: Buffer;
  try {
    encryptionKey = await resolveDataKey(oauthKeySource({ id: userId, ...userRow }));
  } catch (err) {
    if (!(err instanceof CryptoError)) throw err;
    console.error("data key unavailable for user", userId, err.message);
    return null;
  }
  await upgradeLegacyCiphertextsOnce(userId, encryptionKey);
  const now = Date.now();
  return {
    userId,
    encryptionKey,
    createdAt: now,
    lastActivityAt: now,
  };
}
