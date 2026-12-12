import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const recorrect = vi.hoisted(() => vi.fn());
vi.mock("./index", () => ({ recorrectCategories: recorrect }));

const { accounts, categories, categoryRules, institutions, requisitions, transactions, users } =
  await import("@/db/schema");
const { createRuleFromTransactionAction } = await import("./rules-actions");

let txId = 0;
let categoryId = 0;

beforeAll(async () => {
  const { db } = fixture;
  await db.insert(users).values({ id: 1, encryptionSalt: "s1" });
  const [inst] = await db
    .insert(institutions)
    .values({ providerInstitutionId: "I1", name: "Bank", country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await db
    .insert(requisitions)
    .values({
      userId: 1,
      institutionId: inst!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "r1",
    })
    .returning({ id: requisitions.id });
  const [acc] = await db
    .insert(accounts)
    .values({ userId: 1, requisitionId: req!.id, providerAccountId: "ENC", name: "Main" })
    .returning({ id: accounts.id });
  const [tx] = await db
    .insert(transactions)
    .values({
      userId: 1,
      accountId: acc!.id,
      externalId: "t1",
      bookingDate: new Date(Date.UTC(2026, 2, 1)),
      amountCents: -1_200,
      currency: "EUR",
      merchantName: "Cafe Luna",
      rawDescription: "CAFE LUNA MADRID",
    })
    .returning({ id: transactions.id });
  const [cat] = await db
    .insert(categories)
    .values({ slug: "rules-test", nameEs: "Cafés", nameEn: "Cafés", icon: "x", color: "#000" })
    .returning({ id: categories.id });
  txId = tx!.id;
  categoryId = cat!.id;
});

describe("createRuleFromTransactionAction", () => {
  it("keeps the rule and says so when updating past transactions fails, then retries", async () => {
    recorrect.mockRejectedValueOnce(new Error("db busy"));
    expect(await createRuleFromTransactionAction(txId, categoryId)).toEqual({
      ok: true,
      historyFailed: true,
    });
    // Saved by the first attempt, before the history update failed.
    const stored = async () =>
      (await fixture.db.select().from(categoryRules))
        .filter((r) => r.userId === 1)
        .map((r) => ({ id: r.id, categoryId: r.categoryId, createdBy: r.createdBy }));
    const first = await stored();
    expect(first).toEqual([{ id: expect.any(Number), categoryId, createdBy: "user" }]);

    recorrect.mockResolvedValueOnce({ corrected: 1 });
    expect(await createRuleFromTransactionAction(txId, categoryId)).toEqual({
      ok: true,
      applied: 1,
    });
    // The retry kept that same rule instead of adding a second one.
    expect(await stored()).toEqual(first);
  });
});
