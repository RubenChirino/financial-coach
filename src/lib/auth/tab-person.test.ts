import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Several people on one local install share one browser, and every tab shares
 * its session cookie. A page acts only for the person it was rendered for: its
 * requests name that person (`PERSON_HEADER`) and the session lookup refuses
 * one naming someone else. A late response neither adopts nor clears a newer
 * sign-in: ending a session or changing a PIN sets no cookie at all.
 */

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const testEnv = vi.hoisted(() => ({
  APP_SECRET: "test-app-secret-0123456789abcdef0123456789abcdef",
  APP_SECRET_PREVIOUS: undefined as string | undefined,
  AUTH_MODE: "local" as "local" | "oauth",
  NODE_ENV: "test",
  LLM_PROVIDER: "ollama",
  OLLAMA_MODEL: "qwen",
  ANTHROPIC_API_KEY: "test-key",
  ANTHROPIC_MODEL: "claude-default",
}));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

/** The browser's cookie jar, and every write a response made to it. */
const jar = vi.hoisted(() => new Map<string, string>());
const cookieWrites = vi.hoisted(() => [] as string[]);
/** The headers of the request being handled. */
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => {
      cookieWrites.push(`set ${name}`);
      jar.set(name, value);
    },
    delete: (name: string) => {
      cookieWrites.push(`delete ${name}`);
      jar.delete(name);
    },
  }),
  headers: async () => request.headers,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("./oauth-config", () => ({ auth: async () => null }));
vi.mock("./reencrypt", () => ({ upgradeLegacyCiphertextsOnce: async () => {} }));

const { eq } = await import("drizzle-orm");
const s = await import("@/db/schema");
const { lockAction, setupPinAction, switchPersonAction, unlockWithPinAction } = await import(
  "./actions"
);
const { createPersonAction, renameMyselfAction } = await import("./people-actions");
const { changePinAction, chooseOwnPinAction, deleteMyProfileAction } = await import(
  "./security-actions"
);
const { createSession, getCurrentSession, getSessionByToken, getUnlockedSession } = await import(
  "./session"
);
const { getUser } = await import("./user");
const { PERSON_COOKIE, PERSON_HEADER, SESSION_COOKIE } = await import("./constants");
const { _resetAll } = await import("@/lib/security/rate-limit");
const { updateLlmAction } = await import("@/lib/settings/actions");
const { grantCloudLlmConsentAction } = await import("@/lib/advisor/actions");
const { draftOwner, liveDraftOwners } = await import("@/lib/advisor/draft-owner");

function form(fields: Record<string, string | number>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  return fd;
}

const OWNER_PIN = "1234";
const MEMBER_PIN = "2468";

async function setupOwner() {
  const res = await setupPinAction(
    form({ pin: OWNER_PIN, confirm: OWNER_PIN, language: "en", name: "Rubén" }),
  );
  expect(res).toEqual({ ok: true });
  return (await getCurrentSession())?.userId as number;
}

async function addPerson(name: string, pin = "5678") {
  const res = await createPersonAction(form({ name, pin, confirm: pin, language: "es" }));
  expect(res.ok).toBe(true);
  return res.id as number;
}

/** Sign in as a member who was just added, choosing their own PIN. */
async function signInMember(id: number) {
  jar.clear();
  expect(await unlockWithPinAction(form({ profileId: id, pin: "5678" }))).toMatchObject({
    ok: true,
  });
  expect(
    await chooseOwnPinAction(form({ profileId: id, newPin: MEMBER_PIN, confirmPin: MEMBER_PIN })),
  ).toEqual({ ok: true });
}

/** The next requests come from a page rendered for `personId`. */
function fromPageOf(personId: number | null) {
  request.headers = new Headers(personId === null ? {} : { [PERSON_HEADER]: String(personId) });
}

async function userRow(id: number) {
  const [row] = await fixture.db.select().from(s.users).where(eq(s.users.id, id));
  return row;
}

beforeEach(async () => {
  await fixture.client.execute("DELETE FROM category_rules WHERE user_id IS NOT NULL");
  await fixture.client.execute("DELETE FROM users");
  jar.clear();
  cookieWrites.length = 0;
  request.headers = new Headers();
  _resetAll();
  testEnv.AUTH_MODE = "local";
});

describe("a request from a page rendered for someone else", () => {
  it("has no session at all", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");

    fromPageOf(maria);
    expect(await getCurrentSession()).toBeNull();
    expect(await getUnlockedSession()).toBeNull();
    expect(await getUser()).toBeNull();

    fromPageOf(owner);
    expect((await getCurrentSession())?.userId).toBe(owner);
    // A navigation or a server render names no page: the session is theirs.
    fromPageOf(null);
    expect((await getCurrentSession())?.userId).toBe(owner);
  });

  it("changes nothing for the person signed in now", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    const luis = await addPerson("Luis");
    await signInMember(luis);

    // María's Settings tab, still open after Luis signed in.
    fromPageOf(maria);
    await expect(updateLlmAction("anthropic", "claude-maria")).rejects.toThrow("Not authenticated");
    expect(await renameMyselfAction(form({ id: maria, name: "Mari" }))).toEqual({
      ok: false,
      error: "notAuthenticated",
    });
    const luisRow = await userRow(luis);
    expect(luisRow?.llmProvider).toBe("ollama");
    expect(luisRow?.name).toBe("Luis");

    // Luis's own page does both.
    fromPageOf(luis);
    await updateLlmAction("anthropic", "claude-luis");
    expect((await userRow(luis))?.llmModel).toBe("claude-luis");
  });

  it("refuses a PIN change and a profile deletion", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    const luis = await addPerson("Luis");
    await signInMember(luis);
    const pinHash = (await userRow(luis))?.pinHash;

    // The form names Luis, but the page it sits on was rendered for María.
    fromPageOf(maria);
    const refused = { ok: false, error: "notAuthenticated" };
    expect(
      await changePinAction(
        form({ profileId: luis, currentPin: MEMBER_PIN, newPin: "1357", confirmPin: "1357" }),
      ),
    ).toEqual(refused);
    expect(await deleteMyProfileAction(form({ profileId: luis, pin: MEMBER_PIN }))).toEqual(
      refused,
    );
    expect((await userRow(luis))?.pinHash).toBe(pinHash);
  });
});

describe("ending a session from a page rendered for someone else", () => {
  it.each([
    { what: "switching person", end: () => switchPersonAction() },
    { what: "locking", end: () => lockAction() },
  ])("ends nothing when $what", async ({ end }) => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    await signInMember(maria);
    const marias = jar.get(SESSION_COOKIE);

    // The owner's page, still open after María signed in.
    fromPageOf(owner);
    await Promise.resolve(end()).catch((err: unknown) => {
      expect(String(err)).toContain("REDIRECT:/lock");
    });

    fromPageOf(maria);
    expect((await getSessionByToken(marias))?.userId).toBe(maria);
    expect((await getCurrentSession())?.userId).toBe(maria);
  });
});

describe("cloud AI consent", () => {
  async function withCloudModel(id: number, model: string) {
    await fixture.db
      .update(s.users)
      .set({ llmProvider: "anthropic", llmModel: model })
      .where(eq(s.users.id, id));
  }

  it("is recorded only for the person and the model the dialog showed", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    const luis = await addPerson("Luis");
    await withCloudModel(maria, "claude-maria");
    await withCloudModel(luis, "claude-luis");
    await signInMember(luis);

    // María's dialog, left open while Luis signed in.
    fromPageOf(maria);
    expect(
      await grantCloudLlmConsentAction({ provider: "anthropic", model: "claude-maria" }),
    ).toEqual({ ok: false, error: "unauthenticated" });
    expect((await userRow(luis))?.cloudLlmConsentAt).toBeNull();

    // Luis's own dialog, from before he chose another model.
    fromPageOf(luis);
    expect(
      await grantCloudLlmConsentAction({ provider: "anthropic", model: "claude-old" }),
    ).toEqual({ ok: false, error: "providerChanged" });
    expect(await grantCloudLlmConsentAction({ provider: "ollama", model: "claude-luis" })).toEqual({
      ok: false,
      error: "providerChanged",
    });
    expect((await userRow(luis))?.cloudLlmConsentAt).toBeNull();

    expect(
      await grantCloudLlmConsentAction({ provider: "anthropic", model: "claude-luis" }),
    ).toEqual({ ok: true });
    expect((await userRow(luis))?.cloudLlmConsentAt).toBeInstanceOf(Date);
  });
});

describe("cloud AI consent, when the model changes during the grant", () => {
  it("is not recorded for a model chosen after the check", async () => {
    const owner = await setupOwner();
    await fixture.db
      .update(s.users)
      .set({ llmProvider: "anthropic", llmModel: "claude-new" })
      .where(eq(s.users.id, owner));
    // The grant read the person before a Settings save in another tab.
    const stale = { ...(await userRow(owner)), llmModel: "claude-old" } as Awaited<
      ReturnType<typeof userRow>
    >;
    const read = vi.spyOn(fixture.db.query.users, "findFirst").mockResolvedValueOnce(stale);
    try {
      fromPageOf(owner);
      expect(
        await grantCloudLlmConsentAction({ provider: "anthropic", model: "claude-old" }),
      ).toEqual({ ok: false, error: "providerChanged" });
    } finally {
      read.mockRestore();
    }
    expect((await userRow(owner))?.cloudLlmConsentAt).toBeNull();
  });
});

describe("unsent Coach questions", () => {
  it("belong to one person, never to someone given their id again", async () => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    const row = (await userRow(maria)) as { id: number; createdAt: Date };
    const before = draftOwner(row);
    expect(draftOwner(row)).toBe(before);
    expect(before).toMatch(/^[0-9a-f]{32}$/);
    // Restoring an older database can hand María's id to someone new.
    expect(draftOwner({ id: maria, createdAt: new Date(row.createdAt.getTime() + 1) })).not.toBe(
      before,
    );
    expect(draftOwner({ ...row, id: owner })).not.toBe(before);

    // Everyone on the install keeps theirs; a removed person's are dropped.
    expect(await liveDraftOwners()).toContain(before);
    await fixture.db.delete(s.users).where(eq(s.users.id, maria));
    expect(await liveDraftOwners()).not.toContain(before);
  });
});

describe("signing in", () => {
  it("tells the page's scripts who is signed in", async () => {
    const owner = await setupOwner();
    expect(jar.get(PERSON_COOKIE)).toBe(String(owner));
    const maria = await addPerson("María");
    await signInMember(maria);
    expect(jar.get(PERSON_COOKIE)).toBe(String(maria));
  });
});

describe("a late response", () => {
  it("of the first-PIN page sets no cookie, and keeps the session it came with", async () => {
    await setupOwner();
    const maria = await addPerson("María");
    jar.clear();
    await unlockWithPinAction(form({ profileId: maria, pin: "5678" }));
    const mine = jar.get(SESSION_COOKIE);
    const key = (await getUnlockedSession())?.encryptionKey as Buffer;
    const elsewhere = await createSession(maria, key);
    cookieWrites.length = 0;

    fromPageOf(maria);
    expect(
      await chooseOwnPinAction(
        form({ profileId: maria, newPin: MEMBER_PIN, confirmPin: MEMBER_PIN }),
      ),
    ).toEqual({ ok: true });

    // Arriving after someone else signed in, it couldn't replace them.
    expect(cookieWrites).toEqual([]);
    expect(jar.get(SESSION_COOKIE)).toBe(mine);
    expect((await getCurrentSession())?.userId).toBe(maria);
    // A session opened elsewhere with the PIN the owner chose is ended.
    expect(await getSessionByToken(elsewhere)).toBeNull();
  });

  it("of a PIN change sets no cookie either", async () => {
    const owner = await setupOwner();
    cookieWrites.length = 0;
    fromPageOf(owner);
    expect(
      await changePinAction(
        form({ profileId: owner, currentPin: OWNER_PIN, newPin: "1357", confirmPin: "1357" }),
      ),
    ).toEqual({ ok: true });
    expect(cookieWrites).toEqual([]);
    expect((await getCurrentSession())?.userId).toBe(owner);
  });

  it.each([
    { what: "switching person", member: false, end: () => switchPersonAction() },
    { what: "locking", member: false, end: () => lockAction() },
    {
      what: "deleting your profile",
      member: true,
      end: (id: number) => deleteMyProfileAction(form({ profileId: id, pin: MEMBER_PIN })),
    },
  ])("of $what ends the session it came with and touches no cookie", async ({ member, end }) => {
    const owner = await setupOwner();
    const maria = await addPerson("María");
    const leaving = member ? maria : owner;
    if (member) await signInMember(maria);
    else {
      jar.clear();
      await unlockWithPinAction(form({ profileId: owner, pin: OWNER_PIN }));
    }
    const theirs = jar.get(SESSION_COOKIE);
    cookieWrites.length = 0;

    fromPageOf(leaving);
    await Promise.resolve(end(leaving)).catch((err: unknown) => {
      expect(String(err)).toContain("REDIRECT:/lock");
    });

    // Arriving after someone else signed in, it couldn't sign them out.
    expect(cookieWrites).toEqual([]);
    expect(await getSessionByToken(theirs)).toBeNull();
    expect(await getCurrentSession()).toBeNull();
  });
});
