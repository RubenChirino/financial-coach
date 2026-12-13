import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Recovery on a local install with several people: the owner gives a member
 * who forgot their PIN a new one, and hands ownership over.
 */

// Each sign-in and PIN change runs scrypt, slow on purpose, and a test here
// does up to a dozen: over the default 5 seconds on a CI runner.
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

/** Runs once, right before the next read of a person's row: what commits in between. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>) }));
vi.mock("./people", async (original) => {
  const people = await original<typeof import("./people")>();
  return {
    ...people,
    getPersonForUnlock: async (id: number) => {
      const run = meanwhile.run;
      meanwhile.run = null;
      await run?.();
      return people.getPersonForUnlock(id);
    },
  };
});

const { and, eq } = await import("drizzle-orm");
const s = await import("@/db/schema");
const { decryptField, encryptField, FIELD } = await import("@/lib/crypto");
const { DETACHED_REF, IMPORTED_REFERENCE, MANUAL_REFERENCE } = await import(
  "@/lib/accounts/local-institutions"
);
const { setupPinAction, unlockWithPinAction } = await import("./actions");
const { createPersonAction, resetPersonPinAction, transferOwnershipAction } = await import(
  "./people-actions"
);
const { chooseOwnPinAction } = await import("./security-actions");
const { getUnlockedSession } = await import("./session");
const { resetPersonPin } = await import("./reset-pin");
const { transferOwnership } = await import("./people");
const { deletePerson } = await import("./wipe");
const { loadGoCardlessCredentials, saveGoCardlessCredentials } = await import(
  "@/lib/gocardless/credentials"
);
const { loadTrueLayerCredentials, saveTrueLayerCredentials } = await import(
  "@/lib/truelayer/credentials"
);
const { _resetAll } = await import("@/lib/security/rate-limit");
const { ensureImportedAccount, ensureManualAccount } = await import("@/lib/import/ingest");
const { isRemovedPerson } = await import("./removed");

function form(fields: Record<string, string | number>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  return fd;
}

const OWNER_PIN = "1234";
const GIVEN_PIN = "5678";
const MEMBER_PIN = "2468";
const NEW_PIN = "1357";

const unlock = (profileId: number, pin: string) => unlockWithPinAction(form({ profileId, pin }));

/** This browser's session, also before the person chose their own PIN. */
async function session() {
  const current = await getUnlockedSession();
  if (!current) throw new Error("no session");
  return current;
}

/** The owner, signed in. */
async function setupOwner(): Promise<number> {
  const res = await setupPinAction(
    form({ pin: OWNER_PIN, confirm: OWNER_PIN, language: "en", name: "Rubén" }),
  );
  expect(res).toEqual({ ok: true });
  return (await session()).userId;
}

/** A member who chose their own PIN; the owner is signed in again afterwards. */
async function addMember(ownerId: number, name = "María"): Promise<number> {
  const res = await createPersonAction(
    form({ name, pin: GIVEN_PIN, confirm: GIVEN_PIN, language: "es" }),
  );
  expect(res.ok).toBe(true);
  const id = res.id as number;
  await signInAs(id, GIVEN_PIN);
  expect(
    await chooseOwnPinAction(form({ profileId: id, newPin: MEMBER_PIN, confirmPin: MEMBER_PIN })),
  ).toEqual({
    ok: true,
  });
  await signInAs(ownerId, OWNER_PIN);
  return id;
}

async function signInAs(id: number, pin: string) {
  jar.clear();
  _resetAll();
  const res = await unlock(id, pin);
  expect(res.ok).toBe(true);
  return res;
}

async function institution(): Promise<number> {
  const [row] = await fixture.db
    .insert(s.institutions)
    .values({ providerInstitutionId: `BANK_${Math.random()}`, name: "Banco", country: "ES" })
    .returning({ id: s.institutions.id });
  return row?.id ?? 0;
}

/**
 * Everything a person can have under their data key: a bank consent with an
 * account, its pending link question and stored provider keys, an account
 * added by hand, and one from an imported statement. Returns the ids.
 */
async function giveBankData(userId: number, key: Buffer) {
  const inst = await institution();
  const [bank] = await fixture.db
    .insert(s.requisitions)
    .values({
      userId,
      institutionId: inst,
      provider: "gocardless",
      providerRequisitionId: encryptField("GC-REQ-1", key, FIELD.requisitionRef),
      status: "linked",
      reference: `bank-${userId}`,
    })
    .returning({ id: s.requisitions.id });
  const [manual] = await fixture.db
    .insert(s.requisitions)
    .values({
      userId,
      institutionId: inst,
      provider: "manual",
      providerRequisitionId: encryptField(MANUAL_REFERENCE, key, FIELD.requisitionRef),
      status: "linked",
      reference: MANUAL_REFERENCE,
    })
    .returning({ id: s.requisitions.id });
  const [bankAccount] = await fixture.db
    .insert(s.accounts)
    .values({
      userId,
      requisitionId: bank?.id ?? 0,
      providerAccountId: encryptField("GC-ACC-1", key, FIELD.accountRef),
      ibanHash: "old-digest",
      name: "Cuenta",
    })
    .returning({ id: s.accounts.id });
  await fixture.db.insert(s.accounts).values({
    userId,
    requisitionId: manual?.id ?? 0,
    providerAccountId: encryptField("manual-abc", key, FIELD.accountRef),
    name: "Efectivo",
    kind: "cash",
    isManual: true,
  });
  await fixture.db.insert(s.transactions).values({
    userId,
    accountId: bankAccount?.id ?? 0,
    externalId: `t-${userId}`,
    bookingDate: new Date("2026-11-02"),
    amountCents: -1250,
    currency: "EUR",
    rawDescription: "Mercado",
  });
  await fixture.db.insert(s.providerCredentials).values({
    userId,
    provider: "gocardless",
    encryptedKey: encryptField("secret", key, FIELD.providerCredentials),
  });
  await fixture.db.insert(s.accountLinkChoices).values({
    userId,
    requisitionId: bank?.id ?? 0,
    payload: encryptField("{}", key, FIELD.linkChoicePayload),
  });
  const [person] = await fixture.db.select().from(s.users).where(eq(s.users.id, userId));
  const { accountRowId: importedId } = await ensureImportedAccount({
    userId,
    encryptionKey: key,
    keySalt: person?.encryptionSalt ?? "",
    iban: "ES9121000418450200051332",
  });
  return { bankRequisition: bank?.id ?? 0, bankAccount: bankAccount?.id ?? 0, importedId };
}

const reset = (id: number, pin = OWNER_PIN, newPin = NEW_PIN, confirm = newPin) =>
  resetPersonPinAction(form({ id, newPin, confirm, pin }));

const rowsOf = async (userId: number) => ({
  requisitions: await fixture.db
    .select()
    .from(s.requisitions)
    .where(eq(s.requisitions.userId, userId)),
  accounts: await fixture.db.select().from(s.accounts).where(eq(s.accounts.userId, userId)),
  transactions: await fixture.db
    .select()
    .from(s.transactions)
    .where(eq(s.transactions.userId, userId)),
  credentials: await fixture.db
    .select()
    .from(s.providerCredentials)
    .where(eq(s.providerCredentials.userId, userId)),
  choices: await fixture.db
    .select()
    .from(s.accountLinkChoices)
    .where(eq(s.accountLinkChoices.userId, userId)),
  sessions: await fixture.db.select().from(s.sessions).where(eq(s.sessions.userId, userId)),
});

beforeEach(async () => {
  await fixture.client.execute("DELETE FROM category_rules WHERE user_id IS NOT NULL");
  await fixture.client.execute("DELETE FROM transactions");
  await fixture.client.execute("DELETE FROM import_batches");
  await fixture.client.execute("DELETE FROM users");
  jar.clear();
  _resetAll();
  testEnv.AUTH_MODE = "local";
});

describe("resetting a member's PIN", () => {
  it("lets them in with the new PIN, to choose their own, keeping their history", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);

    expect(await reset(maria)).toEqual({ ok: true, id: maria });

    jar.clear();
    _resetAll();
    expect(await unlock(maria, MEMBER_PIN)).toEqual({ ok: false, error: "wrongPin" });
    expect(await unlock(maria, NEW_PIN)).toMatchObject({ ok: true, mustChangePin: true });
    expect(
      await chooseOwnPinAction(form({ profileId: maria, newPin: "9753", confirmPin: "9753" })),
    ).toEqual({ ok: true });
  });

  it("detaches what the old key held and nothing else, so every row still opens", async () => {
    const owner = await setupOwner();
    const ownerData = await giveBankData(owner, (await session()).encryptionKey);
    const maria = await addMember(owner);
    await signInAs(maria, MEMBER_PIN);
    const ids = await giveBankData(maria, (await session()).encryptionKey);
    const ownerBefore = await rowsOf(owner);
    await signInAs(owner, OWNER_PIN);

    expect(await reset(maria)).toMatchObject({ ok: true });
    const after = await rowsOf(maria);
    expect(after.sessions).toEqual([]);
    expect(after.credentials).toEqual([]);
    expect(after.choices).toEqual([]);
    // History stays.
    expect(after.transactions).toHaveLength(1);
    expect(after.accounts).toHaveLength(3);

    await signInAs(maria, NEW_PIN);
    const key = (await session()).encryptionKey;
    const refOf = new Map(
      after.requisitions.map((r) => [
        r.id,
        decryptField(r.providerRequisitionId, key, FIELD.requisitionRef),
      ]),
    );
    const bank = after.requisitions.find((r) => r.id === ids.bankRequisition);
    expect(bank?.status).toBe("revoked");
    expect(refOf.get(ids.bankRequisition)).toBe(DETACHED_REF);
    const manual = after.requisitions.find((r) => r.reference === MANUAL_REFERENCE);
    expect(manual?.status).toBe("linked");
    expect(refOf.get(manual?.id ?? 0)).toBe(MANUAL_REFERENCE);
    const imported = after.requisitions.find((r) => r.reference === IMPORTED_REFERENCE);
    expect(imported?.status).toBe("linked");
    expect(refOf.get(imported?.id ?? 0)).toBe(IMPORTED_REFERENCE);
    for (const a of after.accounts) {
      expect(decryptField(a.providerAccountId, key, FIELD.accountRef)).toBe(DETACHED_REF);
      expect(a.ibanHash).toBeNull();
    }

    // The owner's rows are exactly as they were.
    const ownerAfter = await rowsOf(owner);
    expect({ ...ownerAfter, sessions: [] }).toEqual({ ...ownerBefore, sessions: [] });
    expect(ownerData.bankAccount).toBeGreaterThan(0);
  });

  it("continues the same imported account when the statement is imported again", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    await signInAs(maria, MEMBER_PIN);
    const { importedId } = await giveBankData(maria, (await session()).encryptionKey);
    await signInAs(owner, OWNER_PIN);
    await reset(maria);

    await signInAs(maria, NEW_PIN);
    const current = await session();
    const key = current.encryptionKey;
    const again = await ensureImportedAccount({
      ...current,
      iban: "ES9121000418450200051332",
    });
    expect(again.accountRowId).toBe(importedId);
    const [row] = await fixture.db.select().from(s.accounts).where(eq(s.accounts.id, importedId));
    expect(decryptField(row?.providerAccountId ?? "", key, FIELD.accountRef)).toBe(
      "ES9121000418450200051332",
    );
    expect(row?.ibanHash).not.toBeNull();
  });

  it("opens a new account rather than guess between two detached ones", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    await signInAs(maria, MEMBER_PIN);
    const before = await session();
    const first = await ensureImportedAccount({
      ...before,
      iban: "ES9121000418450200051332",
    });
    // Same mask ("ES91 •••• 1332"), another account.
    const second = await ensureImportedAccount({
      ...before,
      iban: "ES9100490001500000001332",
    });
    expect(second.accountRowId).not.toBe(first.accountRowId);
    await signInAs(owner, OWNER_PIN);
    await reset(maria);

    await signInAs(maria, NEW_PIN);
    const third = await ensureImportedAccount({
      ...(await session()),
      iban: "ES9121000418450200051332",
    });
    expect([first.accountRowId, second.accountRowId]).not.toContain(third.accountRowId);
  });

  it("lets only one of two statements with the same mask take a detached account", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    await signInAs(maria, MEMBER_PIN);
    await giveBankData(maria, (await session()).encryptionKey);
    await signInAs(owner, OWNER_PIN);
    await reset(maria);

    await signInAs(maria, NEW_PIN);
    const current = await session();
    const { encryptionKey } = current;
    const ibans = ["ES9121000418450200051332", "ES9100490001500000001332"] as const;
    const [a, b] = await Promise.all(
      ibans.map((iban) => ensureImportedAccount({ ...current, iban })),
    );
    expect(a?.accountRowId).not.toBe(b?.accountRowId);
    for (const [i, res] of [a, b].entries()) {
      const [row] = await fixture.db
        .select()
        .from(s.accounts)
        .where(eq(s.accounts.id, res?.accountRowId ?? 0));
      expect(decryptField(row?.providerAccountId ?? "", encryptionKey, FIELD.accountRef)).toBe(
        ibans[i],
      );
    }
  });

  it("refuses what an import still running with the old key would write", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    await signInAs(maria, MEMBER_PIN);
    const old = await session();
    const { importedId } = await giveBankData(maria, old.encryptionKey);
    await signInAs(owner, OWNER_PIN);
    await reset(maria);
    const refused = async (work: Promise<unknown>) =>
      expect(isRemovedPerson(await work.catch((err: unknown) => err))).toBe(true);
    const iban = "ES9121000418450200051332";
    // Same mask ("ES91 •••• 1332"), another account.
    const other = "ES9100490001500000001332";

    const afterReset = await rowsOf(maria);
    await refused(ensureImportedAccount({ ...old, iban }));
    await refused(ensureImportedAccount({ ...old, iban: "ES7921000813610123456789" }));
    await refused(ensureManualAccount({ ...old, currency: "EUR" }));
    expect(await rowsOf(maria)).toEqual(afterReset);

    // Also once the account was taken back with the new key.
    await signInAs(maria, NEW_PIN);
    const again = await ensureImportedAccount({ ...(await session()), iban });
    expect(again.accountRowId).toBe(importedId);
    const taken = await rowsOf(maria);
    await refused(ensureImportedAccount({ ...old, iban: other }));
    expect(await rowsOf(maria)).toEqual(taken);
  });

  it("doesn't let a save with the old key replace the provider keys saved since", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    await signInAs(maria, MEMBER_PIN);
    const old = await session();
    await signInAs(owner, OWNER_PIN);
    await reset(maria);
    const gc = { secretId: "id", secretKey: "key" };
    const tl = { clientId: "id", clientSecret: "secret", environment: "sandbox" as const };
    const refused = async (work: Promise<unknown>) =>
      expect(isRemovedPerson(await work.catch((err: unknown) => err))).toBe(true);
    const saveOld = async () => {
      await refused(saveGoCardlessCredentials(old, { ...gc, secretId: "old" }));
      await refused(saveTrueLayerCredentials(old, { ...tl, clientId: "old" }));
    };

    await saveOld();
    await signInAs(maria, NEW_PIN);
    const current = await session();
    expect(await loadGoCardlessCredentials(maria, current.encryptionKey)).toBeNull();
    expect(await loadTrueLayerCredentials(maria, current.encryptionKey)).toBeNull();

    // Saved twice: the second replaces the first.
    await saveGoCardlessCredentials(current, { ...gc, secretId: "first" });
    await saveTrueLayerCredentials(current, { ...tl, clientId: "first" });
    await saveGoCardlessCredentials(current, gc);
    await saveTrueLayerCredentials(current, tl);
    await saveOld();
    expect(await loadGoCardlessCredentials(maria, current.encryptionKey)).toEqual(gc);
    expect(await loadTrueLayerCredentials(maria, current.encryptionKey)).toEqual(tl);
  });

  it("is not undone by a PIN choice that was already under way", async () => {
    const owner = await setupOwner();
    const res = await createPersonAction(
      form({ name: "Ana", pin: GIVEN_PIN, confirm: GIVEN_PIN, language: "es" }),
    );
    const ana = res.id as number;
    await signInAs(ana, GIVEN_PIN);
    await giveBankData(ana, (await session()).encryptionKey);

    // Her request has read its session; the reset commits before it reads her row.
    meanwhile.run = async () =>
      expect(await resetPersonPin({ ownerId: owner, targetId: ana, pin: NEW_PIN })).toBe("reset");
    expect(
      await chooseOwnPinAction(
        form({ profileId: ana, newPin: MEMBER_PIN, confirmPin: MEMBER_PIN }),
      ),
    ).toEqual({ ok: false, error: "notAuthenticated" });

    // The reset's PIN and key stand: everything it rewrote still opens.
    expect((await rowsOf(ana)).sessions).toEqual([]);
    await signInAs(ana, NEW_PIN);
    const key = (await session()).encryptionKey;
    for (const a of (await rowsOf(ana)).accounts)
      expect(decryptField(a.providerAccountId, key, FIELD.accountRef)).toBe(DETACHED_REF);
  });

  it("needs the owner's PIN, a 4-digit PIN typed twice, and a member", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    expect(await reset(maria, "0000")).toEqual({ ok: false, error: "wrongPin" });
    _resetAll();
    expect(await reset(maria, OWNER_PIN, "12")).toEqual({ ok: false, error: "invalidPin" });
    expect(await reset(maria, OWNER_PIN, NEW_PIN, "7777")).toEqual({
      ok: false,
      error: "mismatch",
    });
    expect(await reset(owner)).toEqual({ ok: false, error: "cannotResetSelf" });
    expect(await reset(9999)).toEqual({ ok: false, error: "notFound" });
    // Nothing changed: her own PIN still works.
    jar.clear();
    _resetAll();
    expect(await unlock(maria, MEMBER_PIN)).toMatchObject({ ok: true });
  });

  it("is the owner's alone", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    const ana = await addMember(owner, "Ana");
    await signInAs(maria, MEMBER_PIN);
    expect(await reset(ana, MEMBER_PIN)).toEqual({ ok: false, error: "ownerOnly" });
    // Asked by someone who is no longer the owner: nothing applies, and she
    // stays signed in.
    await signInAs(ana, MEMBER_PIN);
    const before = await rowsOf(ana);
    expect(before.sessions).not.toEqual([]);
    expect(await resetPersonPin({ ownerId: maria, targetId: ana, pin: NEW_PIN })).toBe("changed");
    expect(await rowsOf(ana)).toEqual(before);
    jar.clear();
    _resetAll();
    expect(await unlock(ana, MEMBER_PIN)).toMatchObject({ ok: true });
  });
});

describe("handing over ownership", () => {
  const transfer = (id: number, pin = OWNER_PIN) => transferOwnershipAction(form({ id, pin }));
  const roleOf = async (id: number) =>
    (await fixture.db.select({ role: s.users.role }).from(s.users).where(eq(s.users.id, id)))[0]
      ?.role;

  it("makes the member the owner and the owner a member", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    expect(await transfer(maria)).toEqual({ ok: true, id: maria });
    expect(await roleOf(maria)).toBe("owner");
    expect(await roleOf(owner)).toBe("member");

    // The former owner manages nothing any more; the new one does.
    expect(await transfer(maria)).toEqual({ ok: false, error: "ownerOnly" });
    await signInAs(maria, MEMBER_PIN);
    expect(await transfer(owner, MEMBER_PIN)).toEqual({ ok: true, id: owner });
  });

  it("wins over a removal or a departure that was already under way", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    await signInAs(maria, MEMBER_PIN);
    await giveBankData(maria, (await session()).encryptionKey);
    const before = await rowsOf(maria);
    // Both had checked that she is a member before this committed.
    expect(await transferOwnership(owner, maria)).toBe(true);

    expect(await deletePerson(maria, { removedBy: owner })).toBe(false);
    expect(await deletePerson(maria)).toBe(false);
    expect(await rowsOf(maria)).toEqual(before);
    expect(await roleOf(maria)).toBe("owner");
    // Nor does the former owner remove anyone.
    const ana = (
      await fixture.db
        .insert(s.users)
        .values({ encryptionSalt: "x", pinHash: "x", pinSalt: "x", name: "Ana" })
        .returning({ id: s.users.id })
    )[0]?.id as number;
    expect(await deletePerson(ana, { removedBy: owner })).toBe(false);
    expect(await deletePerson(ana, { removedBy: maria })).toBe(true);
  });

  it("waits until the member has chosen their own PIN", async () => {
    const owner = await setupOwner();
    const res = await createPersonAction(
      form({ name: "Ana", pin: GIVEN_PIN, confirm: GIVEN_PIN, language: "es" }),
    );
    const ana = res.id as number;
    expect(await transfer(ana)).toEqual({ ok: false, error: "pinNotChosen" });
    expect(await roleOf(owner)).toBe("owner");
  });

  it("needs the owner's PIN and someone else on the install", async () => {
    const owner = await setupOwner();
    const maria = await addMember(owner);
    expect(await transfer(maria, "0000")).toEqual({ ok: false, error: "wrongPin" });
    expect(await transfer(owner)).toEqual({ ok: false, error: "alreadyOwner" });
    expect(await transfer(9999)).toEqual({ ok: false, error: "notFound" });
    const owners = await fixture.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(and(eq(s.users.role, "owner")));
    expect(owners).toEqual([{ id: owner }]);
  });
});
