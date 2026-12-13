"use server";

import { and, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { env } from "@/lib/env";
import { isLocale, type Locale } from "@/lib/i18n/config";
import {
  countPeople,
  getPersonForUnlock,
  isOwner,
  isUniqueViolation,
  MAX_PEOPLE,
  NewPinSchema,
  nameTaken,
  PersonNameSchema,
  personNameKey,
  provisionPinUser,
  transferOwnership,
} from "./people";
import { confirmOwnPin } from "./pin-confirm";
import { resetPersonPin } from "./reset-pin";
import { getCurrentSession, type SessionData } from "./session";
import { deletePerson } from "./wipe";

/**
 * Managing the people on a local install. Every action here is owner-only
 * (except renaming yourself), local-mode only, and refuses guests. The
 * owner's role is read from the database on each call, never trusted from
 * the client. Actions that take something away from a person also need the
 * owner's own PIN.
 */

export interface PeopleActionResult {
  ok: boolean;
  error?: string;
  id?: number;
}

type Guard = { session: SessionData } | { error: string };

/** A signed-in, non-guest person on a local install. */
async function localSession(): Promise<Guard> {
  if (env().AUTH_MODE === "oauth") return { error: "notAvailable" };
  const session = await getCurrentSession();
  if (!session) return { error: "notAuthenticated" };
  if (session.isGuest) return { error: "notAvailable" };
  return { session };
}

async function ownerSession(): Promise<Guard> {
  const guard = await localSession();
  if ("error" in guard) return guard;
  if (!(await isOwner(guard.session.userId))) return { error: "ownerOnly" };
  return guard;
}

function parseId(raw: FormDataEntryValue | null): number | null {
  return typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

function firstIssue(error: { issues: { message: string }[] }, fallback: string): string {
  return error.issues[0]?.message ?? fallback;
}

/**
 * Add a person with the name and PIN the owner chose. They are a member, and
 * they choose their own PIN on their first unlock (the owner knows this one).
 * No session is opened: the owner stays signed in.
 */
export async function createPersonAction(formData: FormData): Promise<PeopleActionResult> {
  const guard = await ownerSession();
  if ("error" in guard) return { ok: false, error: guard.error };

  const name = PersonNameSchema.safeParse(String(formData.get("name") ?? ""));
  if (!name.success) return { ok: false, error: firstIssue(name.error, "nameInvalid") };
  const language = String(formData.get("language") ?? "es");
  if (!isLocale(language)) return { ok: false, error: "invalidLanguage" };
  const pin = String(formData.get("pin") ?? "");
  if (!NewPinSchema.safeParse(pin).success) return { ok: false, error: "invalidPin" };
  if (pin !== String(formData.get("confirm") ?? "")) return { ok: false, error: "mismatch" };

  if ((await countPeople()) >= MAX_PEOPLE) return { ok: false, error: "tooManyPeople" };
  if (await nameTaken(name.data)) return { ok: false, error: "nameTaken" };

  // A household usually shares a currency: start them on the owner's.
  const [owner] = await db
    .select({ currency: users.currency })
    .from(users)
    .where(eq(users.id, guard.session.userId))
    .limit(1);

  let created: Awaited<ReturnType<typeof provisionPinUser>>;
  try {
    created = await provisionPinUser({
      name: name.data,
      pin,
      language: language as Locale,
      role: "member",
      addedBy: guard.session.userId,
      mustChangePin: true,
      currency: owner?.currency,
    });
  } catch (err) {
    // Someone took the name between the check and the insert.
    if (isUniqueViolation(err)) return { ok: false, error: "nameTaken" };
    throw err;
  }
  if (!created) {
    // The insert's own checks refused: the install filled up, or was wiped.
    const stillOwner = await isOwner(guard.session.userId);
    return { ok: false, error: stillOwner ? "tooManyPeople" : "ownerOnly" };
  }

  revalidatePath("/settings");
  return { ok: true, id: created.userId };
}

async function rename(id: number, raw: string): Promise<PeopleActionResult> {
  const name = PersonNameSchema.safeParse(raw);
  if (!name.success) return { ok: false, error: firstIssue(name.error, "nameInvalid") };
  if (!(await getPersonForUnlock(id))) return { ok: false, error: "notFound" };
  if (await nameTaken(name.data, id)) return { ok: false, error: "nameTaken" };
  try {
    await db
      .update(users)
      .set({ name: name.data, nameKey: personNameKey(name.data), updatedAt: new Date() })
      .where(and(eq(users.id, id), isNotNull(users.pinHash), eq(users.isGuest, false)));
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "nameTaken" };
    throw err;
  }
  revalidatePath("/", "layout");
  return { ok: true, id };
}

/** The owner renames anyone, themselves included. */
export async function renamePersonAction(formData: FormData): Promise<PeopleActionResult> {
  const guard = await ownerSession();
  if ("error" in guard) return { ok: false, error: guard.error };
  const id = parseId(formData.get("id"));
  if (id === null) return { ok: false, error: "notFound" };
  return rename(id, String(formData.get("name") ?? ""));
}

/**
 * Any person renames themselves. The form names whose it is (`id`): one left
 * open in another tab must not rename whoever signed in since.
 */
export async function renameMyselfAction(formData: FormData): Promise<PeopleActionResult> {
  const guard = await localSession();
  if ("error" in guard) return { ok: false, error: guard.error };
  if (parseId(formData.get("id")) !== guard.session.userId) {
    return { ok: false, error: "notAuthenticated" };
  }
  return rename(guard.session.userId, String(formData.get("name") ?? ""));
}

/**
 * Remove a member and everything that is theirs, sessions included
 * (`deletePerson`). The owner can't remove
 * themselves here; they hand over ownership first, or wipe the install.
 */
export async function removePersonAction(formData: FormData): Promise<PeopleActionResult> {
  const guard = await ownerSession();
  if ("error" in guard) return { ok: false, error: guard.error };
  const id = parseId(formData.get("id"));
  if (id === null) return { ok: false, error: "notFound" };
  if (id === guard.session.userId) return { ok: false, error: "cannotRemoveSelf" };

  const pinError = await confirmOwnPin(guard.session.userId, String(formData.get("pin") ?? ""));
  if (pinError) return { ok: false, error: pinError };

  const [target] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, id),
        eq(users.role, "member"),
        isNotNull(users.pinHash),
        eq(users.isGuest, false),
      ),
    )
    .limit(1);
  if (!target) return { ok: false, error: "notFound" };
  // Ownership moved while this ran: nothing was deleted.
  if (!(await deletePerson(target.id, { removedBy: guard.session.userId }))) {
    return { ok: false, error: "tryAgain" };
  }

  revalidatePath("/settings");
  return { ok: true, id };
}

/**
 * Give a member who forgot their PIN a new one (`resetPersonPin`): they keep
 * their history, lose their bank connections and stored provider keys, and
 * choose their own PIN on the next unlock. Needs the owner's own PIN. The
 * owner's own PIN is changed in Security, never here.
 */
export async function resetPersonPinAction(formData: FormData): Promise<PeopleActionResult> {
  const guard = await ownerSession();
  if ("error" in guard) return { ok: false, error: guard.error };
  const id = parseId(formData.get("id"));
  if (id === null) return { ok: false, error: "notFound" };
  if (id === guard.session.userId) return { ok: false, error: "cannotResetSelf" };

  const pin = String(formData.get("newPin") ?? "");
  if (!NewPinSchema.safeParse(pin).success) return { ok: false, error: "invalidPin" };
  if (pin !== String(formData.get("confirm") ?? "")) return { ok: false, error: "mismatch" };

  const pinError = await confirmOwnPin(guard.session.userId, String(formData.get("pin") ?? ""));
  if (pinError) return { ok: false, error: pinError };

  const outcome = await resetPersonPin({ ownerId: guard.session.userId, targetId: id, pin });
  if (outcome === "notFound") return { ok: false, error: "notFound" };
  // Their PIN changed, or ownership moved, while this ran: nothing applied.
  if (outcome === "changed") return { ok: false, error: "tryAgain" };

  revalidatePath("/settings");
  return { ok: true, id };
}

/**
 * Hand ownership to a member, who must have chosen their own PIN. The owner
 * becomes a member: this is how an owner leaves, or stops being the one who
 * manages the install. Needs the owner's own PIN.
 */
export async function transferOwnershipAction(formData: FormData): Promise<PeopleActionResult> {
  const guard = await ownerSession();
  if ("error" in guard) return { ok: false, error: guard.error };
  const id = parseId(formData.get("id"));
  if (id === null) return { ok: false, error: "notFound" };
  if (id === guard.session.userId) return { ok: false, error: "alreadyOwner" };

  const target = await getPersonForUnlock(id);
  if (!target) return { ok: false, error: "notFound" };
  if (target.mustChangePin) return { ok: false, error: "pinNotChosen" };

  const pinError = await confirmOwnPin(guard.session.userId, String(formData.get("pin") ?? ""));
  if (pinError) return { ok: false, error: pinError };

  if (!(await transferOwnership(guard.session.userId, id))) {
    return { ok: false, error: "tryAgain" };
  }
  revalidatePath("/", "layout");
  return { ok: true, id };
}
