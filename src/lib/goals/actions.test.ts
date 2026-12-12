import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));

const { categories, goals, users } = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { updateGoalAction } = await import("./actions");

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
