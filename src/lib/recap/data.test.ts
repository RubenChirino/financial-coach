import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, categories, institutions, requisitions, transactions, users } = await import(
  "@/db/schema"
);
const { getMonthSummaries } = await import("@/lib/dashboard/summary");
const { getMonthlyRecap } = await import("./data");

const USER = 1;
// Clear of the categories the migrations create.
const HOME = 901;
const FUN = 902;
/** `monthsBack`: 1 is the recap's month, 2 the one before it. */
let spend: (
  id: string,
  categoryId: number,
  amountCents: number,
  currency: string,
  monthsBack?: number,
) => Promise<void>;

beforeAll(async () => {
  // Nothing goes online: JPY has no stored rate.
  vi.stubGlobal("fetch", async () => {
    throw new Error("offline");
  });
  const { db } = fixture;
  await db.insert(users).values({ id: USER, encryptionSalt: "a" });
  await db
    .insert(institutions)
    .values({ id: 1, providerInstitutionId: "I", name: "Bank", country: "ES" });
  await db.insert(requisitions).values({
    id: 1,
    userId: USER,
    institutionId: 1,
    providerRequisitionId: "ENC",
    status: "linked",
    reference: "r",
  });
  await db.insert(accounts).values({
    id: 1,
    userId: USER,
    requisitionId: 1,
    providerAccountId: "ENC-A",
    name: "Main",
    currency: "EUR",
    balanceCents: 0,
  });
  await db.insert(categories).values([
    { id: HOME, slug: "t-home", nameEs: "Casa", nameEn: "Home", icon: "x", color: "#000" },
    { id: FUN, slug: "t-fun", nameEs: "Ocio", nameEn: "Fun", icon: "x", color: "#000" },
  ]);
  const now = new Date();
  spend = async (id, categoryId, amountCents, currency, monthsBack = 1) => {
    await db.insert(transactions).values({
      userId: USER,
      accountId: 1,
      categoryId,
      externalId: id,
      bookingDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 10)),
      amountCents: -amountCents,
      currency,
      rawDescription: id,
    });
  };
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("getMonthlyRecap", () => {
  const recap = async () =>
    getMonthlyRecap(USER, "en", {
      months: await getMonthSummaries(USER, -5, 0),
      lastOffset: 0,
      worth: null,
    });

  it("ranks the categories only when all the spending could be converted", async () => {
    await spend("a", HOME, 9_000, "EUR");
    await spend("b", FUN, 1_000, "EUR");
    // The month before, compared against: Home only, and a different amount.
    await spend("p", HOME, 4_000, "EUR", 2);
    expect((await recap())?.top.map((c) => [c.name, c.spentCents, c.beforeCents])).toEqual([
      ["Home", 9_000, 4_000],
      ["Fun", 1_000, 0],
    ]);

    // Worth an unknown amount: Fun could be the biggest.
    await spend("c", FUN, 5_000_000, "JPY");
    const partial = await recap();
    expect(partial?.unconverted).toEqual(["JPY"]);
    expect(partial?.top).toEqual([]);
  });

  it("is skipped when Home's months are in another currency than its own reads", async () => {
    await spend("d", HOME, 2_000, "EUR");
    const months = (await getMonthSummaries(USER, -5, 0)).map((m) => ({ ...m, currency: "GBP" }));
    expect(await getMonthlyRecap(USER, "en", { months, lastOffset: 0, worth: null })).toBeNull();
  });
});
