import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const testEnv = vi.hoisted(() => ({
  APP_SECRET: "test-app-secret-0123456789abcdef0123456789abcdef",
  APP_SECRET_PREVIOUS: undefined as string | undefined,
  AUTH_MODE: "local" as "local" | "oauth",
  NODE_ENV: "test",
}));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

// A cookie jar standing in for the browser.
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
const oauthUser = vi.hoisted(() => ({ id: null as number | null }));
vi.mock("./oauth-config", () => ({
  auth: async () => (oauthUser.id == null ? null : { user: { userId: oauthUser.id } }),
}));

const { eq } = await import("drizzle-orm");
const { providerCredentials, sessions, users } = await import("@/db/schema");
const {
  CryptoError,
  decrypt,
  deriveEncryptionKey,
  deriveOAuthEncryptionKey,
  deriveOAuthKek,
  derivePinKek,
  decryptField,
  deriveAppSubkey,
  encrypt,
  encryptField,
  FIELD,
  generateDataKey,
  generateSalt,
  legacyPinHash,
  unwrapDataKey,
  verifyPin,
  wrapDataKey,
} = await import("@/lib/crypto");
const { upgradeLegacyCiphertexts } = await import("./reencrypt");
const { oauthKeySource, pinKeySource, resolveDataKey } = await import("./keys");
const { setupPinAction, unlockWithPinAction } = await import("./actions");
const { changePinAction } = await import("./security-actions");
const { createSession, enterGuestMode, getCurrentSession, getSessionByToken, SESSION_COOKIE } =
  await import("./session");
const { _resetAll } = await import("@/lib/security/rate-limit");

const SECRET = testEnv.APP_SECRET;

function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

const unlock = (pin: string) => unlockWithPinAction(form({ pin }));
const changePin = async (currentPin: string, newPin: string) => {
  const profileId = String((await getCurrentSession())?.userId ?? "");
  return changePinAction(form({ profileId, currentPin, newPin, confirmPin: newPin }));
};

async function sessionKey(): Promise<Buffer> {
  const s = await getCurrentSession();
  if (!s) throw new Error("no session");
  return s.encryptionKey;
}

async function storedWrappedDek(id: number): Promise<string | null> {
  const [row] = await fixture.db
    .select({ wrappedDek: users.wrappedDek })
    .from(users)
    .where(eq(users.id, id));
  return row?.wrappedDek ?? null;
}

/** A PIN user from before envelope encryption: no wrapped key, data under the derived key. */
async function legacyPinUser(id: number, pin: string, encryptionSalt = generateSalt()) {
  const pinSalt = generateSalt();
  await fixture.db
    .insert(users)
    .values({ id, pinHash: legacyPinHash(pin, pinSalt), pinSalt, encryptionSalt });
  const legacyKey = deriveEncryptionKey(pin, SECRET, encryptionSalt);
  return { id, encryptionSalt, legacyKey, ciphertext: encrypt("bank-token", legacyKey) };
}

beforeEach(async () => {
  await fixture.client.execute("DELETE FROM users");
  jar.clear();
  _resetAll();
  testEnv.AUTH_MODE = "local";
  testEnv.APP_SECRET = SECRET;
  testEnv.APP_SECRET_PREVIOUS = undefined;
  oauthUser.id = null;
});

async function storedPinHash(id: number): Promise<string> {
  const [row] = await fixture.db
    .select({ pinHash: users.pinHash })
    .from(users)
    .where(eq(users.id, id));
  return row?.pinHash ?? "";
}

async function storedCredential(id: number): Promise<string> {
  const [row] = await fixture.db
    .select({ value: providerCredentials.encryptedKey })
    .from(providerCredentials)
    .where(eq(providerCredentials.userId, id));
  return row?.value ?? "";
}

describe("data key primitives", () => {
  const kek = generateDataKey();
  const dek = generateDataKey();

  it("round-trips a wrapped key in the v1 format", () => {
    const wrapped = wrapDataKey(dek, kek, 1);
    expect(wrapped).toMatch(/^v1:/);
    expect(unwrapDataKey(wrapped, kek, 1).equals(dek)).toBe(true);
  });

  it("binds a wrapped key to its user", () => {
    expect(() => unwrapDataKey(wrapDataKey(dek, kek, 1), kek, 2)).toThrow(CryptoError);
  });

  it("rejects a wrong KEK, tampering and unknown versions", () => {
    const wrapped = wrapDataKey(dek, kek, 1);
    expect(() => unwrapDataKey(wrapped, generateDataKey(), 1)).toThrow(CryptoError);
    const raw = Buffer.from(wrapped.slice(3), "base64");
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1;
    expect(() => unwrapDataKey(`v1:${raw.toString("base64")}`, kek, 1)).toThrow(CryptoError);
    expect(() => unwrapDataKey(`v2:${wrapped.slice(3)}`, kek, 1)).toThrow(CryptoError);
  });

  it("derives KEKs distinct from the legacy data keys", () => {
    const salt = generateSalt();
    expect(
      derivePinKek("1234", SECRET, salt).equals(deriveEncryptionKey("1234", SECRET, salt)),
    ).toBe(false);
    expect(deriveOAuthKek(SECRET, salt).equals(deriveOAuthEncryptionKey(SECRET, salt))).toBe(false);
    expect(deriveOAuthKek(SECRET, salt).equals(deriveOAuthKek(SECRET, salt))).toBe(true);
    expect(deriveOAuthKek(SECRET, salt).equals(deriveOAuthKek(SECRET, generateSalt()))).toBe(false);
  });
});

describe("PIN mode", () => {
  it("gives a new user a random data key, wrapped under the PIN", async () => {
    expect(await setupPinAction(form({ pin: "1234", confirm: "1234", language: "en" }))).toEqual({
      ok: true,
    });
    const [user] = await fixture.db.select().from(users);
    if (!user) throw new Error("no user");
    const key = await sessionKey();
    expect(key.equals(deriveEncryptionKey("1234", SECRET, user.encryptionSalt))).toBe(false);
    const wrapped = user.wrappedDek ?? "";
    expect(
      unwrapDataKey(wrapped, derivePinKek("1234", SECRET, user.encryptionSalt), user.id),
    ).toEqual(key);
  });

  it("upgrades a legacy user on unlock, keeping the same key", async () => {
    const u = await legacyPinUser(1, "1234");
    // A session opened before the deploy keeps working unchanged.
    jar.set(SESSION_COOKIE, await createSession(u.id, u.legacyKey));
    expect((await sessionKey()).equals(u.legacyKey)).toBe(true);

    jar.clear();
    expect(await unlock("1234")).toMatchObject({ ok: true });
    expect(decrypt(u.ciphertext, await sessionKey())).toBe("bank-token");
    const wrapped = await storedWrappedDek(u.id);
    expect(wrapped).toMatch(/^v1:/);

    jar.clear();
    expect(await unlock("1234")).toMatchObject({ ok: true });
    expect(decrypt(u.ciphertext, await sessionKey())).toBe("bank-token");
    expect(await storedWrappedDek(u.id)).toBe(wrapped);
  });

  it("rejects a wrong PIN before touching the data key", async () => {
    const u = await legacyPinUser(1, "1234");
    expect(await unlock("9999")).toEqual({ ok: false, error: "wrongPin" });
    expect(await storedWrappedDek(u.id)).toBeNull();
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("changes the PIN without losing access to existing ciphertext", async () => {
    const u = await legacyPinUser(1, "1234");
    // Change straight from a pre-deploy session: the key is still unwrapped.
    jar.set(SESSION_COOKIE, await createSession(u.id, u.legacyKey));
    const otherDevice = await createSession(u.id, u.legacyKey);

    const mine = jar.get(SESSION_COOKIE);
    expect(await changePin("1234", "5678")).toEqual({ ok: true });
    expect(decrypt(u.ciphertext, await sessionKey())).toBe("bank-token");
    // The user's other sessions are revoked; this one stays, cookie and all.
    expect(await getSessionByToken(otherDevice)).toBeNull();
    expect(await fixture.db.select().from(sessions)).toHaveLength(1);
    expect(jar.get(SESSION_COOKIE)).toBe(mine);

    jar.clear();
    expect(await unlock("1234")).toEqual({ ok: false, error: "wrongPin" });
    expect(await unlock("5678")).toMatchObject({ ok: true });
    expect(decrypt(u.ciphertext, await sessionKey())).toBe("bank-token");

    // And again, now that the key is wrapped.
    expect(await changePin("5678", "2468")).toEqual({ ok: true });
    jar.clear();
    expect(await unlock("2468")).toMatchObject({ ok: true });
    expect(decrypt(u.ciphertext, await sessionKey())).toBe("bank-token");
  });

  it("applies none of a PIN change whose guard no longer holds", async () => {
    const u = await legacyPinUser(1, "1234");
    const mine = await createSession(u.id, u.legacyKey);
    const existing = await createSession(u.id, u.legacyKey);
    const { revokeOtherSessionsIfPinHash } = await import("./session");
    const [changed] = await fixture.db.batch([
      fixture.db
        .update(users)
        .set({ pinHash: "new-hash" })
        .where(eq(users.pinHash, "a-hash-from-a-concurrent-change"))
        .returning({ id: users.id }),
      revokeOtherSessionsIfPinHash(u.id, mine, "new-hash"),
    ]);
    expect(changed).toHaveLength(0);
    expect(await getSessionByToken(existing)).not.toBeNull();
    expect(await getSessionByToken(mine)).not.toBeNull();
  });

  it("fails closed when the stored key has been tampered with", async () => {
    const u = await legacyPinUser(1, "1234");
    expect(await unlock("1234")).toMatchObject({ ok: true });
    const wrapped = (await storedWrappedDek(u.id)) ?? "";
    const raw = Buffer.from(wrapped.slice(3), "base64");
    raw[20] = (raw[20] ?? 0) ^ 1;
    await fixture.db
      .update(users)
      .set({ wrappedDek: `v1:${raw.toString("base64")}` })
      .where(eq(users.id, u.id));
    await fixture.client.execute("DELETE FROM sessions");
    jar.clear();

    expect(await unlock("1234")).toEqual({ ok: false, error: "keyUnavailable" });
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(await fixture.db.select().from(sessions)).toHaveLength(0);
  });
});

describe("OAuth mode", () => {
  beforeEach(() => {
    testEnv.AUTH_MODE = "oauth";
  });

  it("upgrades a legacy user on the first request, keeping the same key", async () => {
    const encryptionSalt = generateSalt();
    await fixture.db.insert(users).values({ id: 7, encryptionSalt, email: "a@example.com" });
    oauthUser.id = 7;
    const legacyKey = deriveOAuthEncryptionKey(SECRET, encryptionSalt);

    expect((await sessionKey()).equals(legacyKey)).toBe(true);
    const wrapped = await storedWrappedDek(7);
    expect(wrapped).toMatch(/^v1:/);
    expect((await sessionKey()).equals(legacyKey)).toBe(true);
    expect(await storedWrappedDek(7)).toBe(wrapped);
  });

  it("fails closed when the stored key does not unwrap", async () => {
    const encryptionSalt = generateSalt();
    const foreign = wrapDataKey(generateDataKey(), generateDataKey(), 7);
    await fixture.db.insert(users).values({ id: 7, encryptionSalt, wrappedDek: foreign });
    oauthUser.id = 7;
    expect(await getCurrentSession()).toBeNull();
  });

  it("gives a guest a random data key, wrapped under the OAuth KEK", async () => {
    await enterGuestMode();
    const [guest] = await fixture.db.select().from(users).where(eq(users.isGuest, true));
    if (!guest?.wrappedDek) throw new Error("guest has no wrapped key");
    const key = await sessionKey();
    expect(key.equals(deriveOAuthEncryptionKey(SECRET, guest.encryptionSalt))).toBe(false);
    expect(
      unwrapDataKey(guest.wrappedDek, deriveOAuthKek(SECRET, guest.encryptionSalt), guest.id),
    ).toEqual(key);
  });
});

describe("resolveDataKey", () => {
  it("does not unwrap a key copied from another user, even under the same KEK", async () => {
    const salt = generateSalt();
    const a = await legacyPinUser(1, "1234", salt);
    const b = await legacyPinUser(2, "1234", salt);
    const keyA = await resolveDataKey(pinKeySource({ ...a, wrappedDek: null }, "1234"));
    const copied = await storedWrappedDek(a.id);
    await fixture.db.update(users).set({ wrappedDek: copied }).where(eq(users.id, b.id));
    expect(keyA.equals(a.legacyKey)).toBe(true);
    await expect(
      resolveDataKey(pinKeySource({ ...b, wrappedDek: copied }, "1234")),
    ).rejects.toBeInstanceOf(CryptoError);
  });

  it("converges when concurrent requests wrap a legacy key first", async () => {
    const u = await legacyPinUser(1, "1234");
    const source = pinKeySource({ ...u, wrappedDek: null }, "1234");
    const keys = await Promise.all(Array.from({ length: 5 }, () => resolveDataKey(source)));
    for (const k of keys) expect(k.equals(u.legacyKey)).toBe(true);
    expect(unwrapDataKey((await storedWrappedDek(u.id)) ?? "", source.kek, u.id)).toEqual(
      u.legacyKey,
    );
  });

  it("converges on one random key when concurrent requests create it", async () => {
    const encryptionSalt = generateSalt();
    await fixture.db.insert(users).values({ id: 9, encryptionSalt });
    const source = {
      ...oauthKeySource({ id: 9, encryptionSalt, wrappedDek: null }),
      initialKey: generateDataKey,
    };
    const keys = await Promise.all(Array.from({ length: 5 }, () => resolveDataKey(source)));
    const stored = unwrapDataKey((await storedWrappedDek(9)) ?? "", source.kek, 9);
    for (const k of keys) expect(k.equals(stored)).toBe(true);
  });
});

describe("peppered PIN verifier", () => {
  it("stores v2 verifiers for new PINs", async () => {
    await setupPinAction(form({ pin: "1234", confirm: "1234", language: "en" }));
    const [user] = await fixture.db.select().from(users);
    expect(user?.pinHash).toMatch(/^v2:[0-9a-f]{64}$/);
  });

  it("upgrades a legacy verifier on a successful unlock only", async () => {
    const u = await legacyPinUser(31, "1234");
    const legacy = await storedPinHash(u.id);
    expect(await unlock("9999")).toEqual({ ok: false, error: "wrongPin" });
    expect(await storedPinHash(u.id)).toBe(legacy);

    expect(await unlock("1234")).toMatchObject({ ok: true });
    const upgraded = await storedPinHash(u.id);
    expect(upgraded).toMatch(/^v2:/);
    jar.clear();
    expect(await unlock("1234")).toMatchObject({ ok: true });
    expect(await storedPinHash(u.id)).toBe(upgraded);
  });

  it("writes a v2 verifier on PIN change", async () => {
    const u = await legacyPinUser(32, "1234");
    jar.set(SESSION_COOKIE, await createSession(u.id, u.legacyKey));
    expect(await changePin("1234", "5678")).toEqual({ ok: true });
    expect(await storedPinHash(u.id)).toMatch(/^v2:/);
  });
});

describe("lazy re-encryption of legacy column values", () => {
  it("rewrites a user's legacy values to v2, readable only in their own column", async () => {
    const u = await legacyPinUser(41, "1234");
    await fixture.db.insert(providerCredentials).values({
      userId: u.id,
      provider: "gocardless",
      encryptedKey: encrypt("creds", u.legacyKey),
    });

    expect(await upgradeLegacyCiphertexts(u.id, u.legacyKey)).toEqual({
      upgraded: 1,
      unreadable: 0,
    });
    const value = await storedCredential(u.id);
    expect(value).toMatch(/^v2:/);
    expect(decryptField(value, u.legacyKey, FIELD.providerCredentials)).toBe("creds");
    expect(() => decryptField(value, u.legacyKey, FIELD.accountRef)).toThrow(CryptoError);

    // Idempotent: a second pass finds nothing to do.
    expect(await upgradeLegacyCiphertexts(u.id, u.legacyKey)).toEqual({
      upgraded: 0,
      unreadable: 0,
    });
    expect(await storedCredential(u.id)).toBe(value);
  });

  it("leaves values it can't read, and other users' values, untouched", async () => {
    const a = await legacyPinUser(42, "1234");
    const b = await legacyPinUser(43, "1234");
    const foreign = encrypt("not mine", generateDataKey());
    await fixture.db
      .insert(providerCredentials)
      .values({ userId: a.id, provider: "gocardless", encryptedKey: foreign });
    const bValue = encrypt("b creds", b.legacyKey);
    await fixture.db
      .insert(providerCredentials)
      .values({ userId: b.id, provider: "gocardless", encryptedKey: bValue });

    expect(await upgradeLegacyCiphertexts(a.id, a.legacyKey)).toEqual({
      upgraded: 0,
      unreadable: 1,
    });
    expect(await storedCredential(a.id)).toBe(foreign);
    expect(await storedCredential(b.id)).toBe(bValue);
  });

  it("runs after a PIN unlock", async () => {
    const u = await legacyPinUser(44, "1234");
    await fixture.db
      .insert(providerCredentials)
      .values({ userId: u.id, provider: "truelayer", encryptedKey: encrypt("tl", u.legacyKey) });
    expect(await unlock("1234")).toMatchObject({ ok: true });
    const value = await storedCredential(u.id);
    expect(value).toMatch(/^v2:/);
    expect(decryptField(value, await sessionKey(), FIELD.providerCredentials)).toBe("tl");
  });

  it("keeps v2 values exactly as they are", async () => {
    const u = await legacyPinUser(45, "1234");
    const v2 = encryptField("fresh", u.legacyKey, FIELD.providerCredentials);
    await fixture.db
      .insert(providerCredentials)
      .values({ userId: u.id, provider: "gocardless", encryptedKey: v2 });
    expect(await upgradeLegacyCiphertexts(u.id, u.legacyKey)).toEqual({
      upgraded: 0,
      unreadable: 0,
    });
    expect(await storedCredential(u.id)).toBe(v2);
  });
});

describe("APP_SECRET rotation", () => {
  const NEW_SECRET = "rotated-app-secret-fedcba9876543210fedcba9876543210";

  /** Switch to NEW_SECRET, keeping the old one as APP_SECRET_PREVIOUS unless `null`. */
  function rotate(previous: string | null = SECRET) {
    testEnv.APP_SECRET = NEW_SECRET;
    testEnv.APP_SECRET_PREVIOUS = previous ?? undefined;
  }

  it("PIN mode: moves the wrapped key and the verifier to the new secret on unlock", async () => {
    await setupPinAction(form({ pin: "1234", confirm: "1234", language: "en" }));
    const [before] = await fixture.db.select().from(users);
    if (!before) throw new Error("no user");
    const key = await sessionKey();
    jar.clear();

    rotate();
    expect(await unlock("1234")).toMatchObject({ ok: true });
    expect((await sessionKey()).equals(key)).toBe(true);

    const [after] = await fixture.db.select().from(users);
    if (!after?.wrappedDek || !after.pinHash || !after.pinSalt) throw new Error("no user");
    expect(
      unwrapDataKey(
        after.wrappedDek,
        derivePinKek("1234", NEW_SECRET, after.encryptionSalt),
        after.id,
      ),
    ).toEqual(key);
    expect(
      verifyPin("1234", after.pinSalt, after.pinHash, [deriveAppSubkey(NEW_SECRET, "pin-pepper")]),
    ).toEqual({ ok: true, upgrade: false });

    // Once everything moved, the previous secret can go.
    rotate(null);
    jar.clear();
    expect(await unlock("1234")).toMatchObject({ ok: true });
    expect((await sessionKey()).equals(key)).toBe(true);
  });

  it("PIN mode: without APP_SECRET_PREVIOUS a rotated install can't be unlocked", async () => {
    await setupPinAction(form({ pin: "1234", confirm: "1234", language: "en" }));
    jar.clear();
    rotate(null);
    expect(await unlock("1234")).toEqual({ ok: false, error: "wrongPin" });
  });

  it("OAuth mode: re-wraps the data key under the new secret on the next request", async () => {
    testEnv.AUTH_MODE = "oauth";
    const encryptionSalt = generateSalt();
    const dek = generateDataKey();
    await fixture.db.insert(users).values({
      id: 51,
      encryptionSalt,
      email: "r@example.com",
      wrappedDek: wrapDataKey(dek, deriveOAuthKek(SECRET, encryptionSalt), 51),
    });
    oauthUser.id = 51;

    rotate();
    expect((await sessionKey()).equals(dek)).toBe(true);
    const wrapped = (await storedWrappedDek(51)) ?? "";
    expect(unwrapDataKey(wrapped, deriveOAuthKek(NEW_SECRET, encryptionSalt), 51)).toEqual(dek);
    expect(() => unwrapDataKey(wrapped, deriveOAuthKek(SECRET, encryptionSalt), 51)).toThrow(
      CryptoError,
    );
  });
});
