import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));

const {
  accounts,
  budgets,
  categories,
  goals,
  institutions,
  investFxRates,
  requisitions,
  transactions,
  users,
} = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { createGoalAction, recomputeGoalsProgressAction, updateGoalAction } = await import(
  "./actions"
);

let categoryId = 0;
beforeAll(async () => {
  await fixture.db.insert(users).values({ id: 1, encryptionSalt: "s1" });
  const [c] = await fixture.db
    .insert(categories)
    .values({ slug: "save", nameEs: "Ahorro", nameEn: "Savings", icon: "x", color: "#000" })
    .returning({ id: categories.id });
  categoryId = c!.id;
});

async function linkedGoal(savedCents: number) {
  const [g] = await fixture.db
    .insert(goals)
    .values({ userId: 1, title: "Trip", targetCents: 10_000, savedCents, categoryId })
    .returning({ id: goals.id });
  return g!.id;
}
const read = async (id: number) =>
  (await fixture.db.select().from(goals).where(eq(goals.id, id)))[0];

describe("updateGoalAction", () => {
  it("keeps the category when only the target goes down and clamps the saved amount", async () => {
    const id = await linkedGoal(8_000);
    const res = await updateGoalAction({
      id,
      title: "Trip",
      emoji: "🎯",
      targetCents: 5_000,
      savedCents: 8_000,
    });
    expect(res.ok).toBe(true);
    expect(await read(id)).toMatchObject({ targetCents: 5_000, savedCents: 5_000, categoryId });
  });

  it("takes the goal off its category when the user types a new saved amount", async () => {
    const id = await linkedGoal(2_000);
    await updateGoalAction({
      id,
      title: "Trip",
      emoji: "🎯",
      targetCents: 10_000,
      savedCents: 3_000,
    });
    expect(await read(id)).toMatchObject({ savedCents: 3_000, categoryId: null });
  });
});

describe("a goal's currency", () => {
  const input = { title: "Car", emoji: "🚗", targetCents: 10_000, savedCents: 0 };

  it("is the one the form was labelled with, and an edit keeps it", async () => {
    // The home currency (EUR) changed in another tab while this form said USD.
    const res = await createGoalAction({ ...input, currency: "usd" });
    const id = res.ok ? (res.data?.id ?? 0) : 0;
    expect(await read(id)).toMatchObject({ targetCents: 10_000, currency: "USD" });
    await updateGoalAction({ ...input, id, targetCents: 12_000 });
    expect(await read(id)).toMatchObject({ targetCents: 12_000, currency: "USD" });
  });

  it("must be a real one", async () => {
    expect(await createGoalAction({ ...input, currency: "EURO" })).toEqual({
      ok: false,
      error: "invalidCurrency",
    });
  });
});

describe("progress from a category's budget", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is counted in the goal's currency, and left alone without a rate", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const db = fixture.db;
    await db.delete(goals);
    const [inst] = await db
      .insert(institutions)
      .values({ providerInstitutionId: "BANK", name: "Bank", country: "ES" })
      .returning({ id: institutions.id });
    const [req] = await db
      .insert(requisitions)
      .values({
        userId: 1,
        providerRequisitionId: "r",
        institutionId: inst!.id,
        status: "linked",
        reference: "r",
      })
      .returning({ id: requisitions.id });
    const [acc] = await db
      .insert(accounts)
      .values({ userId: 1, requisitionId: req!.id, providerAccountId: "enc", name: "Main" })
      .returning({ id: accounts.id });
    const spend = (externalId: string, currency: string, amountCents: number) =>
      db.insert(transactions).values({
        userId: 1,
        accountId: acc!.id,
        externalId,
        bookingDate: new Date(),
        amountCents,
        currency,
        rawDescription: externalId,
        categoryId,
      });
    // 1 EUR = 1.25 USD, so $1 = €0.80. No GBP rate.
    await db.insert(investFxRates).values({
      base: "EUR",
      quote: "USD",
      day: new Date().toISOString().slice(0, 10),
      rate: 1.25,
    });
    // €100 a month, with €20 and $25 (€20) spent: €60 left, which is $75.
    await db
      .insert(budgets)
      .values({ userId: 1, categoryId, monthlyCents: 10_000, currency: "EUR" });
    await spend("a", "EUR", -2_000);
    await spend("b", "USD", -2_500);
    const [g] = await db
      .insert(goals)
      .values({ userId: 1, title: "US", targetCents: 90_000, currency: "USD", categoryId })
      .returning({ id: goals.id });
    expect(await recomputeGoalsProgressAction()).toMatchObject({ ok: true, data: { updated: 1 } });
    expect((await read(g!.id))?.savedCents).toBe(7_500);

    await spend("c", "GBP", -100);
    expect(await recomputeGoalsProgressAction()).toMatchObject({ ok: true, data: { updated: 0 } });
    expect((await read(g!.id))?.savedCents).toBe(7_500);
  });
});

describe("createGoalAction for a person removed meanwhile", () => {
  it("answers as signed out and stores nothing", async () => {
    await fixture.db.delete(users).where(eq(users.id, 1));
    const res = await createGoalAction({
      title: "Late",
      emoji: "🎯",
      targetCents: 10_000,
      savedCents: 0,
      currency: "EUR",
    });
    expect(res).toEqual({ ok: false, error: "unauthenticated" });
    expect(await fixture.db.select().from(goals)).toEqual([]);
  });
});
