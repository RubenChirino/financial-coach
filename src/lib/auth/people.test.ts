import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Several people on one local install: onboarding makes the owner, the owner
 * adds people, each unlocks with their own PIN, chooses their own PIN, and
 * the owner (only) removes people or wipes the install.
 */

// Each sign-in and PIN change runs scrypt, slow on purpose: several in one
// test come close to the default 5 seconds on a CI runner.
vi.setConfig({ testTimeout: 30_000 });

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const testEnv = vi.hoisted(() => ({
  APP_SECRET: "test-app-secret-0123456789abcdef0123456789abcdef",
  APP_SECRET_PREVIOUS: undefined as string | undefined,
  AUTH_MODE: "local" as "local" | "oauth",
  NODE_ENV: "test",
}));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("./oauth-config", () => ({ auth: async () => null }));

/** Runs inside an unlock, after the PIN was checked and before its session is stored. */
const duringUnlock = vi.hoisted(() => ({ run: null as null | (() => Promise<void>) }));
vi.mock("./reencrypt", () => ({
  upgradeLegacyCiphertextsOnce: async () => {
    await duringUnlock.run?.();
  },
}));

const { eq, sql } = await import("drizzle-orm");
const s = await import("@/db/schema");
const { encryptField, decryptField } = await import("@/lib/crypto");
const { setupPinAction, switchPersonAction, unlockWithPinAction } = await import("./actions");
const { createPersonAction, removePersonAction, renameMyselfAction, renamePersonAction } =
  await import("./people-actions");
const { changePinAction, chooseOwnPinAction, deleteAllDataAction, deleteMyProfileAction } =
  await import("./security-actions");
const { createSession, getCurrentSession, getSessionByToken, getUnlockedSession, enterGuestMode } =
  await import("./session");
const { getUser } = await import("./user");
const { confirmOwnPin } = await import("./pin-confirm");
const { deletePerson, UNCASCADED_PERSON_TABLES, wipeLocalInstallation } = await import("./wipe");
const { MAX_PEOPLE, provisionPinUser } = await import("./people");
const { isRemovedPerson } = await import("./removed");
const { appendMessage, startTurn } = await import("@/lib/advisor/conversations");
const { PROFILE_COOKIE, SESSION_COOKIE } = await import("./constants");
const { _resetAll } = await import("@/lib/security/rate-limit");
const { ensureImportedAccount } = await import("@/lib/import/ingest");

function form(fields: Record<string, string | number>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  return fd;
}

const OWNER_PIN = "1234";

async function setupOwner(name = "Rubén") {
  const res = await setupPinAction(
    form({ pin: OWNER_PIN, confirm: OWNER_PIN, language: "en", name }),
  );
  expect(res).toEqual({ ok: true });
  return (await currentUserId()) as number;
}

async function currentUserId(): Promise<number | null> {
  return (await getCurrentSession())?.userId ?? null;
}

async function addPerson(name: string, pin = "5678", language = "es") {
  const res = await createPersonAction(form({ name, pin, confirm: pin, language }));
  expect(res.ok).toBe(true);
  return res.id as number;
}

const unlock = (profileId: number | "", pin: string) =>
  unlockWithPinAction(form({ profileId, pin }));

const chooseOwnPin = (profileId: number, newPin: string, confirmPin = newPin) =>
  chooseOwnPinAction(form({ profileId, newPin, confirmPin }));

/** A member's own PIN, once they replaced the one the owner chose. */
const MEMBER_PIN = "2468";

/** Sign in as a member who was just added with `pin`, choosing their own PIN. */
async function signInMember(id: number, pin = "5678") {
  jar.clear();
  expect(await unlock(id, pin)).toMatchObject({ ok: true, mustChangePin: true });
  const res = await chooseOwnPin(id, MEMBER_PIN);
  expect(res).toEqual({ ok: true });
}

async function userRow(id: number) {
  const [row] = await fixture.db.select().from(s.users).where(eq(s.users.id, id));
  return row;
}

beforeEach(async () => {
  // Rules point at users with NO ACTION and transactions at batches likewise.
  await fixture.client.execute("DELETE FROM category_rules WHERE user_id IS NOT NULL");
  await fixture.client.execute("DELETE FROM transactions");
  await fixture.client.execute("DELETE FROM import_batches");
  await fixture.client.execute("DELETE FROM users");
  await fixture.client.execute("DELETE FROM categories WHERE slug LIKE 'cat-%'");
  jar.clear();
  _resetAll();
  testEnv.AUTH_MODE = "local";
  duringUnlock.run = null;
});

describe("onboarding", () => {
  it("makes the first person the owner, with their name", async () => {
    const id = await setupOwner();
    const row = await userRow(id);
    expect(row?.role).toBe("owner");
    expect(row?.name).toBe("Rubén");
    expect(row?.mustChangePin).toBe(false);
    expect(jar.get(PROFILE_COOKIE)).toBe(String(id));
  });

  it("refuses a second first-run setup", async () => {
    await setupOwner();
    const res = await setupPinAction(form({ pin: "1111", confirm: "1111", language: "en" }));
    expect(res).toEqual({ ok: false, error: "alreadySetup" });
  });
});

describe("adding a person", () => {
  it("creates a member who must choose their own PIN, keeping the owner signed in", async () => {
    const owner = await setupOwner();
    await fixture.db.update(s.users).set({ currency: "USD" }).where(eq(s.users.id, owner));
    const id = await addPerson("María");
    const row = await userRow(id);
    expect(row).toMatchObject({
      role: "member",
      name: "María",
      mustChangePin: true,
      language: "es",
      currency: "USD",
    });
    expect(row?.wrappedDek).toMatch(/^v1:/);
    expect(await currentUserId()).toBe(owner);
  });

  it("refuses names already taken, ignoring case", async () => {
    await setupOwner();
    await addPerson("María");
    const res = await createPersonAction(
      form({ name: "  maría ", pin: "1111", confirm: "1111", language: "es" }),
    );
    expect(res).toEqual({ ok: false, error: "nameTaken" });
  });

  it("refuses names that differ only in accented letters' case or Unicode form", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    for (const name of ["MARÍA", "MARI\u0301A"]) {
      expect(
        await createPersonAction(form({ name, pin: "1111", confirm: "1111", language: "es" })),
      ).toEqual({ ok: false, error: "nameTaken" });
    }
    // Their own name in another case is a fine rename, and frees nothing.
    expect((await renamePersonAction(form({ id: maria, name: "MARÍA" }))).ok).toBe(true);
    expect(
      await createPersonAction(
        form({ name: "maría", pin: "1111", confirm: "1111", language: "es" }),
      ),
    ).toEqual({ ok: false, error: "nameTaken" });
  });

  it("folds the sharp s in either case, when adding and when renaming", async () => {
    await setupOwner();
    const add = (name: string) =>
      createPersonAction(form({ name, pin: "1111", confirm: "1111", language: "es" }));
    const strasse = await addPerson("Straße");
    for (const name of ["STRAẞE", "STRASSE", "strasse"]) {
      expect(await add(name)).toEqual({ ok: false, error: "nameTaken" });
    }
    const ana = await addPerson("Ana");
    expect(await renamePersonAction(form({ id: ana, name: "STRAẞE" }))).toEqual({
      ok: false,
      error: "nameTaken",
    });
    // Their own name with the capital sharp s is still theirs to take.
    expect((await renamePersonAction(form({ id: strasse, name: "STRAẞE" }))).ok).toBe(true);
    expect(await add("Straße")).toEqual({ ok: false, error: "nameTaken" });
  });

  it("lets one of two simultaneous additions of the same name in", async () => {
    await setupOwner();
    const add = (name: string) =>
      createPersonAction(form({ name, pin: "1111", confirm: "1111", language: "es" }));
    const results = await Promise.all([add("Íñigo"), add("ÍÑIGO")]);
    expect(results.map((r) => r.error ?? "ok").sort()).toEqual(["nameTaken", "ok"]);
  });

  it("validates the name and the PIN", async () => {
    await setupOwner();
    const bad = (fields: Record<string, string>) =>
      createPersonAction(
        form({ name: "Ana", pin: "1111", confirm: "1111", language: "es", ...fields }),
      );
    expect(await bad({ name: "   " })).toEqual({ ok: false, error: "nameRequired" });
    expect(await bad({ name: "x".repeat(41) })).toEqual({ ok: false, error: "nameTooLong" });
    // Forty letters typed with combining accents are 80 code units, still 40 letters.
    const decomposed = "e\u0301".repeat(40);
    expect(decomposed.length).toBe(80);
    expect((await bad({ name: decomposed })).ok).toBe(true);
    expect(await bad({ name: "A\u0000B" })).toEqual({ ok: false, error: "nameInvalid" });
    expect(await bad({ pin: "12a4", confirm: "12a4" })).toEqual({ ok: false, error: "invalidPin" });
    expect(await bad({ confirm: "2222" })).toEqual({ ok: false, error: "mismatch" });
    expect(await bad({ language: "fr" })).toEqual({ ok: false, error: "invalidLanguage" });
  });

  it(`stops at ${MAX_PEOPLE} people`, async () => {
    await setupOwner();
    for (let i = 1; i < MAX_PEOPLE; i++) await addPerson(`Person ${i}`);
    const res = await createPersonAction(
      form({ name: "One more", pin: "1111", confirm: "1111", language: "es" }),
    );
    expect(res).toEqual({ ok: false, error: "tooManyPeople" });
  });

  it("lets one of two simultaneous additions into the last place", async () => {
    await setupOwner();
    for (let i = 1; i < MAX_PEOPLE - 1; i++) await addPerson(`Person ${i}`);
    const add = (name: string) =>
      createPersonAction(form({ name, pin: "1111", confirm: "1111", language: "es" }));
    const results = await Promise.all([add("Ana"), add("Luis")]);
    expect(results.map((r) => r.error ?? "ok").sort()).toEqual(["ok", "tooManyPeople"]);
    expect(await fixture.db.select().from(s.users)).toHaveLength(MAX_PEOPLE);
  });

  it("adds nobody once the owner who asked is gone", async () => {
    const owner = await setupOwner();
    await wipeLocalInstallation(owner);
    const created = await provisionPinUser({
      name: "María",
      pin: "5678",
      language: "es",
      role: "member",
      addedBy: owner,
      mustChangePin: true,
    });
    expect(created).toBeNull();
    expect(await fixture.db.select().from(s.users)).toEqual([]);
  });

  it("never gives a removed person's id to someone new", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    await deletePerson(maria);
    expect(await addPerson("Ana")).toBeGreaterThan(maria);
  });

  it("nor one that was used and freed while the new person was being added", async () => {
    const owner = await setupOwner();
    const all = fixture.db.all.bind(fixture.db);
    let used = 0;
    // Right after the id is picked, someone else gets it and is removed again.
    const spy = vi.spyOn(fixture.db, "all").mockImplementationOnce((async (query: never) => {
      const rows = (await all(query)) as { id: number }[];
      used = rows[0]?.id ?? 0;
      await fixture.db.insert(s.users).values({ id: used, encryptionSalt: "x", role: "member" });
      await fixture.db.delete(s.users).where(eq(s.users.id, used));
      return rows;
    }) as never);
    try {
      const created = await provisionPinUser({
        name: "Ana",
        pin: "5678",
        language: "es",
        role: "member",
        addedBy: owner,
        mustChangePin: true,
      });
      expect(used).toBeGreaterThan(owner);
      expect(created?.userId).toBe(used + 1);
      expect(await unlock(used + 1, "5678")).toMatchObject({ ok: true });
    } finally {
      spy.mockRestore();
    }
  });

  it("is the owner's alone", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    await signInMember(maria);
    const res = await createPersonAction(
      form({ name: "Ana", pin: "1111", confirm: "1111", language: "es" }),
    );
    expect(res).toEqual({ ok: false, error: "ownerOnly" });
  });

  it("is not available without a session, to a guest or in OAuth mode", async () => {
    const fields = form({ name: "Ana", pin: "1111", confirm: "1111", language: "es" });
    expect(await createPersonAction(fields)).toEqual({ ok: false, error: "notAuthenticated" });
    testEnv.AUTH_MODE = "oauth";
    expect(await createPersonAction(fields)).toEqual({ ok: false, error: "notAvailable" });
  });

  it("is not available to a guest, whatever the mode", async () => {
    const fields = form({ name: "Ana", pin: "1111", confirm: "1111", language: "es" });
    await enterGuestMode();
    // Local mode never opens a guest session itself, so hand the action one:
    // the guest check has to refuse it, not the OAuth one.
    testEnv.AUTH_MODE = "oauth";
    const guest = await getCurrentSession();
    expect(guest?.isGuest).toBe(true);
    testEnv.AUTH_MODE = "local";
    const spy = vi.spyOn(await import("./session"), "getCurrentSession").mockResolvedValue(guest);
    try {
      expect(await createPersonAction(fields)).toEqual({ ok: false, error: "notAvailable" });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("unlocking", () => {
  it("keeps today's flow when there is one person: no profile id needed", async () => {
    const owner = await setupOwner();
    jar.clear();
    expect(await unlock("", OWNER_PIN)).toMatchObject({ ok: true });
    expect(await currentUserId()).toBe(owner);
  });

  it("asks which person when there are several", async () => {
    await setupOwner();
    await addPerson("María");
    jar.clear();
    expect(await unlock("", OWNER_PIN)).toEqual({ ok: false, error: "pickPerson" });
  });

  it("opens the chosen person's session, in their language", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    jar.clear();
    expect(await unlock(maria, "5678")).toMatchObject({ ok: true, mustChangePin: true });
    expect((await getUnlockedSession())?.userId).toBe(maria);
    expect(jar.get(PROFILE_COOKIE)).toBe(String(maria));
    expect([...jar.values()]).toContain("es");
  });

  it("treats another person's PIN, an unknown id and a guest like a wrong PIN", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    await enterGuestMode();
    const [guest] = await fixture.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.isGuest, true));
    jar.clear();
    expect(await unlock(maria, OWNER_PIN)).toEqual({ ok: false, error: "wrongPin" });
    expect(await unlock(999, OWNER_PIN)).toEqual({ ok: false, error: "wrongPin" });
    expect(await unlock(guest?.id ?? 0, OWNER_PIN)).toEqual({ ok: false, error: "wrongPin" });
    expect(await unlock("abc" as unknown as number, OWNER_PIN)).toEqual({
      ok: false,
      error: "wrongPin",
    });
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("locks out one person without locking out the others", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    jar.clear();
    for (let i = 0; i < 5; i++) await unlock(maria, "0000");
    expect(await unlock(maria, "5678")).toEqual({ ok: false, error: "lockedOut" });
    expect((await unlock(owner, OWNER_PIN)).ok).toBe(true);
  });

  it("locks out the install when guesses are spread over several people", async () => {
    const owner = await setupOwner();
    const ids = [owner];
    for (const name of ["A", "B", "C"]) ids.push(await addPerson(name));
    jar.clear();
    // Three wrong guesses each stays inside every per-person allowance…
    for (const id of ids) for (let i = 0; i < 3; i++) await unlock(id, "0000");
    // …but twelve in all trips the install-wide one.
    expect(await unlock(owner, OWNER_PIN)).toEqual({ ok: false, error: "lockedOut" });
  });

  it("keeps the install-wide count when someone gets in", async () => {
    const owner = await setupOwner();
    const ids: number[] = [];
    for (const name of ["A", "B", "C"]) ids.push(await addPerson(name));
    jar.clear();
    for (const id of ids) for (let i = 0; i < 3; i++) await unlock(id, "0000");
    // The owner's own PIN clears the owner's bucket, not the nine guesses.
    expect((await unlock(owner, OWNER_PIN)).ok).toBe(true);
    await unlock(ids[0] as number, "0000");
    expect(await unlock(owner, OWNER_PIN)).toEqual({ ok: false, error: "lockedOut" });
  });

  it("applies a backoff that starts while a request is waiting", async () => {
    const owner = await setupOwner();
    jar.clear();
    // All of them pass the first check before any failure is recorded.
    const guesses = Array.from({ length: 10 }, () => unlock(999, "0000"));
    const [last] = (await Promise.all([...guesses, unlock(owner, OWNER_PIN)])).slice(-1);
    expect(last).toEqual({ ok: false, error: "lockedOut" });
  });

  it("opens no session when the PIN changes after it was checked", async () => {
    const owner = await setupOwner();
    jar.clear();
    duringUnlock.run = async () => {
      await fixture.db.update(s.users).set({ pinHash: "another" }).where(eq(s.users.id, owner));
      await fixture.db.delete(s.sessions);
    };
    expect(await unlock(owner, OWNER_PIN)).toEqual({ ok: false, error: "wrongPin" });
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(await fixture.db.select().from(s.sessions)).toEqual([]);
  });

  it("is not available in OAuth mode", async () => {
    await setupOwner();
    testEnv.AUTH_MODE = "oauth";
    expect(await unlock("", OWNER_PIN)).toEqual({ ok: false, error: "notAvailable" });
  });
});

describe("confirming your own PIN", () => {
  it("applies a backoff that starts while a request is waiting", async () => {
    const owner = await setupOwner();
    const guesses = Array.from({ length: 4 }, () => confirmOwnPin(owner, "0000"));
    const results = await Promise.all([...guesses, confirmOwnPin(owner, OWNER_PIN)]);
    expect(results.at(-1)).toBe("lockedOut");
  });
});

describe("getUser", () => {
  it("is nobody without a session, even with one person on the install", async () => {
    const owner = await setupOwner();
    expect((await getUser())?.id).toBe(owner);
    jar.clear();
    expect(await getUser()).toBeNull();
  });
});

describe("choosing your own PIN", () => {
  it("comes first: until then their session opens nothing else", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    jar.clear();
    await unlock(maria, "5678");
    expect(await getCurrentSession()).toBeNull();
    expect(await getUser()).toBeNull();
    expect(await renameMyselfAction(form({ id: maria, name: "Mari" }))).toEqual({
      ok: false,
      error: "notAuthenticated",
    });
    expect((await chooseOwnPin(maria, "2468")).ok).toBe(true);
    expect(await currentUserId()).toBe(maria);
  });

  it("replaces the owner's PIN for them and keeps their data key", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    jar.clear();
    await unlock(maria, "5678");
    const key = (await getUnlockedSession())?.encryptionKey as Buffer;
    const secret = encryptField("bank-token", key, "provider_credentials.encrypted_key");

    const res = await chooseOwnPin(maria, "2468");
    expect(res).toEqual({ ok: true });
    expect((await userRow(maria))?.mustChangePin).toBe(false);
    expect(await currentUserId()).toBe(maria);

    jar.clear();
    expect(await unlock(maria, "5678")).toEqual({ ok: false, error: "wrongPin" });
    expect(await unlock(maria, "2468")).toMatchObject({ ok: true });
    const after = (await getCurrentSession())?.encryptionKey as Buffer;
    expect(decryptField(secret, after, "provider_credentials.encrypted_key")).toBe("bank-token");
  });

  it("refuses the PIN they were given, and anyone who doesn't have to", async () => {
    const owner = await setupOwner();
    expect(await chooseOwnPin(owner, "2468")).toEqual({
      ok: false,
      error: "notAvailable",
    });
    const maria = await addPerson("María");
    jar.clear();
    await unlock(maria, "5678");
    expect(await chooseOwnPin(maria, "5678")).toEqual({
      ok: false,
      error: "samePin",
    });
    expect(await chooseOwnPin(maria, "2468", "1357")).toEqual({
      ok: false,
      error: "mismatch",
    });
  });
});

describe("a form left open after someone else signed in", () => {
  it("neither renames them nor sets their PIN", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    const luis = await addPerson("Luis", "4321");
    jar.clear();
    await unlock(luis, "4321");
    const refused = { ok: false, error: "notAuthenticated" };
    expect(await chooseOwnPin(maria, "2468")).toEqual(refused);
    await signInMember(luis, "4321");
    expect(await renameMyselfAction(form({ id: maria, name: "Mari" }))).toEqual(refused);
    expect((await userRow(luis))?.name).toBe("Luis");
  });

  it("deletes nothing and changes no PIN, even when both have the same one", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    const luis = await addPerson("Luis");
    await signInMember(maria);
    await signInMember(luis);
    const refused = { ok: false, error: "notAuthenticated" };
    const pinHash = (await userRow(luis))?.pinHash;
    expect(await deleteMyProfileAction(form({ profileId: maria, pin: MEMBER_PIN }))).toEqual(
      refused,
    );
    const change = { currentPin: MEMBER_PIN, newPin: "1357", confirmPin: "1357" };
    expect(await changePinAction(form({ profileId: maria, ...change }))).toEqual(refused);
    expect((await userRow(luis))?.pinHash).toBe(pinHash);

    // A member's old form must not become the last owner's install wipe.
    await deletePerson(maria);
    await deletePerson(luis);
    jar.clear();
    expect(await unlock("", OWNER_PIN)).toEqual({ ok: true, personId: owner });
    for (const act of [deleteMyProfileAction, deleteAllDataAction]) {
      expect(await act(form({ profileId: maria, pin: OWNER_PIN }))).toEqual(refused);
    }
    expect(await userRow(owner)).toBeDefined();
  });
});

describe("switching person", () => {
  const token = () => jar.get(SESSION_COOKIE);

  it("ends this session only, and forgets who was here", async () => {
    const owner = await setupOwner();
    const mine = token();
    const key = (await getCurrentSession())?.encryptionKey as Buffer;
    const otherDevice = await createSession(owner, key);

    await switchPersonAction();

    expect(await getSessionByToken(mine)).toBeNull();
    expect((await getSessionByToken(otherDevice))?.userId).toBe(owner);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(jar.has(PROFILE_COOKIE)).toBe(false);
  });

  it("does nothing in OAuth mode", async () => {
    await setupOwner();
    const mine = token();
    testEnv.AUTH_MODE = "oauth";
    await switchPersonAction();
    expect(token()).toBe(mine);
    expect(await getSessionByToken(mine)).not.toBeNull();
  });

  it("fails, still signed in, when the session can't be deleted", async () => {
    await setupOwner();
    await fixture.client.execute(
      "CREATE TRIGGER keep_sessions BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    try {
      await expect(switchPersonAction()).rejects.toThrow();
    } finally {
      await fixture.client.execute("DROP TRIGGER keep_sessions");
    }
    expect(jar.has(SESSION_COOKIE)).toBe(true);
  });
});

describe("renaming", () => {
  it("lets the owner rename anyone and a member only themselves", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    expect((await renamePersonAction(form({ id: maria, name: "Mari" }))).ok).toBe(true);
    expect((await userRow(maria))?.name).toBe("Mari");
    expect(await renamePersonAction(form({ id: maria, name: "rubén" }))).toEqual({
      ok: false,
      error: "nameTaken",
    });

    await signInMember(maria);
    expect(await renamePersonAction(form({ id: owner, name: "X" }))).toEqual({
      ok: false,
      error: "ownerOnly",
    });
    expect((await renameMyselfAction(form({ id: maria, name: "María José" }))).ok).toBe(true);
    expect((await userRow(maria))?.name).toBe("María José");
    expect((await userRow(owner))?.name).toBe("Rubén");
  });
});

/** One row in most user tables for `userId`, including the tables without a cascade. */
async function seedPerson(userId: number) {
  const [cat] = await fixture.db
    .insert(s.categories)
    .values({
      slug: `cat-${userId}`,
      nameEs: "x",
      nameEn: "x",
      icon: "x",
      color: "#000",
    })
    .returning({ id: s.categories.id });
  const categoryId = cat?.id ?? 0;
  const [person] = await fixture.db.select().from(s.users).where(eq(s.users.id, userId));
  const { accountRowId } = await ensureImportedAccount({
    userId,
    keySalt: person?.encryptionSalt ?? "",
    encryptionKey: Buffer.alloc(32, userId),
  });
  const [batch] = await fixture.db
    .insert(s.importBatches)
    .values({ userId })
    .returning({ id: s.importBatches.id });
  await fixture.db.insert(s.transactions).values({
    userId,
    accountId: accountRowId,
    importBatchId: batch?.id ?? null,
    externalId: `t-${userId}`,
    bookingDate: new Date(),
    amountCents: -100,
    currency: "EUR",
    rawDescription: "x",
    categoryId,
  });
  await fixture.db.insert(s.categoryRules).values({
    userId,
    createdBy: "user",
    matchPattern: `p-${userId}`,
    matchType: "contains",
    categoryId,
  });
  await fixture.db.insert(s.goals).values({ userId, title: "Trip", targetCents: 1000 });
  await fixture.db.insert(s.insights).values({
    userId,
    kind: "on_track",
    title: "x",
    body: "x",
    actionLabel: "x",
    actionHref: "/",
  });
  const [conv] = await fixture.db
    .insert(s.advisorConversations)
    .values({ userId })
    .returning({ id: s.advisorConversations.id });
  await fixture.db
    .insert(s.advisorMessages)
    .values({ conversationId: conv?.id ?? 0, role: "user", content: "hi" });
  await fixture.db.insert(s.recurringSubscriptions).values({
    userId,
    merchantName: "Netflix",
    averageAmountCents: 1299,
    frequencyDays: 30,
    lastSeenAt: new Date(),
  });
  await fixture.db
    .insert(s.travelCityLabels)
    .values({ userId, tripKey: "k", city: "Paris", source: "user" });
  await fixture.db.insert(s.investBrokers).values({ userId, name: "Broker" });
  await fixture.db.insert(s.investSettings).values({ userId });
}

/** Rows per table that carry `user_id = userId`. */
async function rowsOf(userId: number): Promise<Record<string, number>> {
  const tables = await fixture.client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'",
  );
  const out: Record<string, number> = {};
  for (const { name } of tables.rows) {
    const cols = await fixture.client.execute(`PRAGMA table_info("${String(name)}")`);
    if (!cols.rows.some((c) => c.name === "user_id")) continue;
    const n = await fixture.client.execute({
      sql: `SELECT count(*) AS n FROM "${String(name)}" WHERE user_id = ?`,
      args: [userId],
    });
    const count = Number(n.rows[0]?.n);
    if (count > 0) out[String(name)] = count;
  }
  return out;
}

describe("deletePerson", () => {
  it("removes every row of one person and none of anyone else's", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    await seedPerson(owner);
    await seedPerson(maria);
    const ownerBefore = await rowsOf(owner);
    const mariaBefore = await rowsOf(maria);
    // The seed reaches every table that lacks a cascade.
    expect(Object.keys(mariaBefore)).toEqual(expect.arrayContaining([...UNCASCADED_PERSON_TABLES]));

    await deletePerson(maria);

    expect(await rowsOf(maria)).toEqual({});
    expect(await userRow(maria)).toBeUndefined();
    expect(await rowsOf(owner)).toEqual(ownerBefore);
    const orphans = await fixture.db.all<{ n: number }>(
      sql`select count(*) as n from advisor_messages where conversation_id not in (select id from advisor_conversations)`,
    );
    expect(orphans[0]?.n).toBe(0);
  });

  it("takes every row of theirs on a database without migration 0043 too", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    await seedPerson(maria);
    const [trigger] = (
      await fixture.client.execute("SELECT sql FROM sqlite_master WHERE name = 'users_delete_rows'")
    ).rows;
    await fixture.client.execute("DROP TRIGGER users_delete_rows");
    try {
      await deletePerson(maria);
      expect(await rowsOf(maria)).toEqual({});
    } finally {
      await fixture.client.execute(String(trigger?.sql));
    }
  });

  it("refuses what a request already under way writes for them afterwards", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    const conversation = await startTurn(maria, null, "hi");
    await deletePerson(maria);

    const late = [
      () => startTurn(maria, null, "hi again"),
      () => fixture.db.insert(s.goals).values({ userId: maria, title: "Trip", targetCents: 1000 }),
      () => fixture.db.insert(s.importBatches).values({ userId: maria }),
    ];
    for (const write of late) {
      const err = await write().then(
        () => null,
        (e: unknown) => e,
      );
      expect(isRemovedPerson(err)).toBe(true);
    }
    // Its conversation went with them, so a reply has nothing to hang off.
    await expect(appendMessage(conversation, "assistant", "hello")).rejects.toThrow();
    expect(await rowsOf(maria)).toEqual({});
    expect(await fixture.db.select().from(s.advisorMessages)).toEqual([]);
  });
});

describe("removing a person", () => {
  it("needs the owner's PIN and removes the member with their data", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    await seedPerson(maria);
    expect(await removePersonAction(form({ id: maria, pin: "0000" }))).toEqual({
      ok: false,
      error: "wrongPin",
    });
    expect(await removePersonAction(form({ id: maria, pin: OWNER_PIN }))).toEqual({
      ok: true,
      id: maria,
    });
    expect(await rowsOf(maria)).toEqual({});
    expect(await currentUserId()).toBe(owner);
  });

  it("never removes the owner, and is the owner's alone", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    expect(await removePersonAction(form({ id: owner, pin: OWNER_PIN }))).toEqual({
      ok: false,
      error: "cannotRemoveSelf",
    });
    await signInMember(maria);
    expect(await removePersonAction(form({ id: owner, pin: MEMBER_PIN }))).toEqual({
      ok: false,
      error: "ownerOnly",
    });
    expect(await userRow(owner)).toBeDefined();
  });
});

describe("deleting your own profile", () => {
  it("lets a member leave, taking only their data", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    await seedPerson(owner);
    await seedPerson(maria);
    const ownerBefore = await rowsOf(owner);
    await signInMember(maria);
    await expect(
      deleteMyProfileAction(form({ profileId: maria, pin: MEMBER_PIN })),
    ).rejects.toThrow("REDIRECT:/lock");
    expect(await rowsOf(maria)).toEqual({});
    expect(await rowsOf(owner)).toEqual(ownerBefore);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("makes an owner with other people hand over ownership first", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    await seedPerson(owner);
    const before = await rowsOf(owner);
    expect(await deleteMyProfileAction(form({ profileId: owner, pin: OWNER_PIN }))).toEqual({
      ok: false,
      error: "transferOwnershipFirst",
    });
    // Checked by the wipe itself, so nothing at all was deleted.
    expect(await rowsOf(owner)).toEqual(before);
    expect(await userRow(maria)).toBeDefined();
  });

  it("wipes the install when the owner is the only person", async () => {
    const owner = await setupOwner();
    await expect(deleteMyProfileAction(form({ profileId: owner, pin: OWNER_PIN }))).rejects.toThrow(
      "REDIRECT:/onboarding",
    );
    expect(await fixture.db.select().from(s.users)).toEqual([]);
  });
});

describe("wiping the install", () => {
  it("is the owner's alone", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    await signInMember(maria);
    expect(await deleteAllDataAction(form({ profileId: maria, pin: MEMBER_PIN }))).toEqual({
      ok: false,
      error: "ownerOnly",
    });
  });

  it("leaves alone an install set up again after another wipe", async () => {
    const first = await setupOwner();
    expect(await wipeLocalInstallation(first)).toBe(true);
    const next = await setupOwner("Ana");
    expect(next).not.toBe(first);
    expect(await wipeLocalInstallation(first)).toBe(false);
    expect(await userRow(next)).toBeDefined();
  });

  it("removes every person, so onboarding can run again", async () => {
    const owner = await setupOwner();
    await addPerson("María");
    await expect(deleteAllDataAction(form({ profileId: owner, pin: OWNER_PIN }))).rejects.toThrow(
      "REDIRECT:/onboarding",
    );
    expect(await fixture.db.select().from(s.users)).toEqual([]);
  });
});
