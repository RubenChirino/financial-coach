"use server";

import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { CryptoError } from "@/lib/crypto";
import { env } from "@/lib/env";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { setLocale } from "@/lib/i18n/locale";
import {
  checkAttempt,
  consumeQuota,
  recordFailure,
  recordSuccess,
  SHARED_POLICY,
} from "@/lib/security/rate-limit";
import { PROFILE_COOKIE, SESSION_COOKIE } from "./constants";
import { pinKeySource, resolveDataKey } from "./keys";
import {
  getPersonForUnlock,
  isUniqueViolation,
  listPeople,
  PersonNameSchema,
  provisionPinUser,
} from "./people";
import { checkPin, upgradePinVerifier } from "./pin";
import { upgradeLegacyCiphertextsOnce } from "./reencrypt";
import {
  clearSessionCookie,
  createSession,
  createSessionIfPinHash,
  destroySession,
  enterGuestMode,
  getCurrentSession,
  getUnlockedSession,
  setSessionCookie,
} from "./session";
import { userExists } from "./user";

/**
 * PIN policy (updated 2026-04-20 for Phase 7c):
 *   - New PINs (setup): exactly 4 digits — the Coin redesign standardises
 *     on a 4-digit PinPad, and security relies on PBKDF2 + session
 *     rate-limiting rather than PIN entropy.
 *   - Unlock: digits only, >=4 characters. Looser than setup so any
 *     pre-7c user with a legacy 6+ digit PIN can still sign in (the new UI
 *     will need a pre-migration flow to collect those — until then, legacy
 *     users must reset via Settings). New users will only ever enter 4
 *     digits through the pad.
 */
const PinSetupSchema = z
  .string()
  .regex(/^\d{4}$/, "mustBeDigits")
  .length(4, "invalidLength");
const PinUnlockSchema = z.string().regex(/^\d+$/, "mustBeDigits").min(4, "invalidLength");

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export async function setupPinAction(formData: FormData): Promise<ActionResult> {
  // Server Actions are ordinary HTTP endpoints — the `/onboarding` page guard
  // does not protect this one. In oauth (hosted) mode there is no PIN flow at
  // all, so an unauthenticated caller must never be able to provision a user
  // row here: on a freshly-deployed instance `userExists()` is still false and
  // the check below would happily let a stranger claim the first account.
  if (env().AUTH_MODE === "oauth") return { ok: false, error: "notAvailable" };

  const pin = String(formData.get("pin") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const language = String(formData.get("language") ?? "es");
  const rawName = formData.get("name");

  if (!isLocale(language)) return { ok: false, error: "invalidLanguage" };
  const parsed = PinSetupSchema.safeParse(pin);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid" };
  }
  if (pin !== confirm) return { ok: false, error: "mismatch" };
  let name: string | null = null;
  if (typeof rawName === "string" && rawName.trim() !== "") {
    const parsedName = PersonNameSchema.safeParse(rawName);
    if (!parsedName.success) {
      return { ok: false, error: parsedName.error.issues[0]?.message ?? "nameInvalid" };
    }
    name = parsedName.data;
  }

  // First run only. Later people are added by the owner (`./people-actions.ts`).
  if (await userExists()) return { ok: false, error: "alreadySetup" };

  let created: Awaited<ReturnType<typeof provisionPinUser>>;
  try {
    created = await provisionPinUser({
      name,
      pin,
      language: language as Locale,
      role: "owner",
      mustChangePin: false,
    });
  } catch (err) {
    // Two first-run requests at once: the one-owner index lets only one in.
    if (isUniqueViolation(err)) return { ok: false, error: "alreadySetup" };
    throw err;
  }
  if (!created) return { ok: false, error: "alreadySetup" };

  const token = await createSession(created.userId, created.encryptionKey);
  await setSessionCookie(token, created.userId);
  await setProfileCookie(created.userId);
  await setLocale(language);

  return { ok: true };
}

/**
 * PIN-unlock rate limiting: a bucket per person, so one person's typos never
 * lock out another, and one for the whole install with a looser schedule, so
 * trying every person doesn't multiply anyone's guesses.
 */
const PIN_UNLOCK_ALL = "pin-unlock:*";
const pinUnlockBucket = (userId: number) => `pin-unlock:${userId}`;

export interface UnlockResult extends ActionResult {
  /** The PIN was chosen by the owner: choose your own before going on. */
  mustChangePin?: boolean;
  /** Who was let in, for the browser's other tabs. */
  personId?: number;
}

/** Which person is unlocking: the form's `profileId`, or the only person there is. */
async function unlockTarget(raw: FormDataEntryValue | null): Promise<number | "pick" | null> {
  if (typeof raw === "string" && raw !== "") {
    return /^\d{1,9}$/.test(raw) ? Number(raw) : null;
  }
  const people = await listPeople();
  if (people.length === 1) return people[0]?.id ?? null;
  return people.length === 0 ? null : "pick";
}

export async function unlockWithPinAction(formData: FormData): Promise<UnlockResult> {
  if (env().AUTH_MODE === "oauth") return { ok: false, error: "notAvailable" };

  // Backoff gate: refuse to even hash the candidate PIN while locked out. This
  // keeps an attacker from chewing CPU on scrypt in a tight loop — the
  // wall-clock barrier is the actual brute-force defense for a 4-digit PIN.
  if (!checkAttempt(PIN_UNLOCK_ALL).allowed) return { ok: false, error: "lockedOut" };

  if (!(await userExists())) return { ok: false, error: "notSetup" };
  const target = await unlockTarget(formData.get("profileId"));
  if (target === "pick") return { ok: false, error: "pickPerson" };

  // An unknown id, a guest or an OAuth row fails exactly like a wrong PIN, and
  // only counts against the shared bucket (no per-id state for made-up ids).
  const fail = (bucket?: string): UnlockResult => {
    if (bucket) recordFailure(bucket);
    recordFailure(PIN_UNLOCK_ALL, SHARED_POLICY);
    return { ok: false, error: "wrongPin" };
  };

  const user = target === null ? null : await getPersonForUnlock(target);
  // Again after the lookups: an install-wide backoff that began while this
  // request waited applies to it too. Nothing awaits from here until the
  // outcome is recorded, so parallel guesses can't outrun either bucket.
  if (!checkAttempt(PIN_UNLOCK_ALL).allowed) return { ok: false, error: "lockedOut" };
  if (!user?.pinHash || !user.pinSalt) return fail();

  const bucket = pinUnlockBucket(user.id);
  if (!checkAttempt(bucket).allowed) return { ok: false, error: "lockedOut" };

  const pin = String(formData.get("pin") ?? "");
  if (!PinUnlockSchema.safeParse(pin).success) return fail(bucket);

  const check = checkPin(pin, user.pinSalt, user.pinHash);
  if (!check.ok) return fail(bucket);

  // Only their own bucket: this PIN says nothing about the guesses at other
  // people's. The shared one expires on its own (`SHARED_POLICY`).
  recordSuccess(bucket);

  // A legacy (unpeppered) verifier, or one under the previous APP_SECRET:
  // replace it now that the PIN is proven.
  const pinHash = check.upgrade
    ? await upgradePinVerifier(user.id, pin, user.pinSalt, user.pinHash)
    : user.pinHash;

  // The PIN is proven; now unwrap the data key (wrapping it first for a
  // legacy user). A stored key that does not unwrap fails closed.
  let encryptionKey: Buffer;
  try {
    encryptionKey = await resolveDataKey(pinKeySource(user, pin));
  } catch (err) {
    if (!(err instanceof CryptoError)) throw err;
    console.error("data key unavailable for user", user.id, err.message);
    return { ok: false, error: "keyUnavailable" };
  }
  await upgradeLegacyCiphertextsOnce(user.id, encryptionKey);
  // The PIN changed since it was checked: the old one opens nothing.
  const token = await createSessionIfPinHash(user.id, encryptionKey, pinHash);
  if (!token) return { ok: false, error: "wrongPin" };
  await setSessionCookie(token, user.id);
  await setProfileCookie(user.id);
  // Each person reads the app in their own language.
  if (isLocale(user.language)) await setLocale(user.language);

  return { ok: true, personId: user.id, ...(user.mustChangePin ? { mustChangePin: true } : {}) };
}

async function setProfileCookie(userId: number): Promise<void> {
  const store = await cookies();
  store.set(PROFILE_COOKIE, String(userId), {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
}

export async function lockAction(): Promise<void> {
  // A guest is authenticated by OUR `fc_session` DB session + cookie, never an
  // Auth.js JWT — even in oauth mode. So tear that down directly. Auth.js
  // `signOut()` would find no JWT to clear and leave the guest cookie in place,
  // which is exactly the "guest can't log out" bug.
  const session = await getCurrentSession();
  if (session?.isGuest) {
    const store = await cookies();
    await destroySession(store.get(SESSION_COOKIE)?.value);
    await clearSessionCookie();
    redirect("/lock");
  }

  // OAuth-mode sign-out goes through Auth.js so it can clear the JWT cookie
  // and (in providers that support it) the upstream session. PIN-mode
  // sign-out destroys our DB session row and leaves the cookie, which then
  // opens nothing: a response that cleared it could arrive after someone else
  // signed in from another tab and sign them out too.
  if (env().AUTH_MODE === "oauth") {
    const { signOut } = await import("./oauth-config");
    await signOut({ redirectTo: "/lock" });
    return;
  }

  await endOwnSession();
  redirect("/lock");
}

/**
 * "Switch person" (local mode): end this session and forget nothing else.
 * Unlike `lockAction` it doesn't redirect: the client then loads the lock
 * screen afresh (on the list of people, `?pick=1`), so no client state of
 * this person outlives the switch.
 *
 * Only the session the request came with ends, and no cookie changes: the
 * response could arrive after someone else signed in from another tab, and
 * must not sign them out (see `setSessionCookie`).
 */
export async function switchPersonAction(): Promise<void> {
  if (env().AUTH_MODE === "oauth") return;
  await endOwnSession();
}

/**
 * End the session this request came with, only if it belongs to the person
 * the page was rendered for (`getUnlockedSession` checks both, on this
 * request's own cookie). A page left open for someone else, whose request
 * arrives with a newer sign-in's cookie, ends nothing.
 */
async function endOwnSession(): Promise<void> {
  if (!(await getUnlockedSession())) return;
  const store = await cookies();
  await destroySession(store.get(SESSION_COOKIE)?.value);
}

/**
 * Start an ephemeral read-only guest session and drop the user on the dashboard
 * with `?guest=1` so the "nothing is saved" notice shows. OAuth mode only.
 */
export async function enterGuestModeAction(): Promise<void> {
  if (env().AUTH_MODE !== "oauth") redirect("/lock");

  // Every call INSERTs a throwaway `users` row that only gets reaped after the
  // 24h TTL, so an unauthenticated caller could hammer this action and grow the
  // table without bound. Cap it per client: a human clicking "try it" needs one
  // or two, never 5 a minute.
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  if (!consumeQuota(`guest:${ip}`, 5, 60_000).allowed) redirect("/lock?error=rateLimited");

  await enterGuestMode();
  redirect("/?guest=1");
}

export async function changeLanguageAction(language: string): Promise<ActionResult> {
  if (!isLocale(language)) return { ok: false, error: "invalidLanguage" };
  const session = await getCurrentSession();
  await setLocale(language);
  if (session) {
    await db
      .update(users)
      .set({ language, updatedAt: new Date() })
      .where(eq(users.id, session.userId));
  }
  return { ok: true };
}
