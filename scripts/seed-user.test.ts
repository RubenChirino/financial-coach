import { describe, expect, it } from "vitest";
import { users } from "../src/db/schema";
import { createTestDb } from "../src/test/db-fixture";
import { seedUserQuery } from "./seed-user";

// The owner after an older member: ownership was handed over.
const { db } = await createTestDb();
await db.insert(users).values([
  { id: 3, encryptionSalt: "a", name: "Ana", role: "member" },
  { id: 5, encryptionSalt: "b", name: "María", role: "owner" },
  { id: 7, encryptionSalt: "c", name: "Luis", role: "member" },
]);

/** The person a seed script would fill, selected as both scripts do. */
async function picked(raw: string | undefined) {
  const q = seedUserQuery(raw);
  if ("error" in q) throw new Error(q.error);
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(q.where)
    .orderBy(...q.orderBy)
    .limit(1);
  return user?.id;
}

describe("seedUserQuery", () => {
  it("picks the owner when SEED_USER_ID is unset, not the oldest person", async () => {
    expect(await picked(undefined)).toBe(5);
    expect(await picked("")).toBe(5);
  });

  it("picks the person it names, and nobody for an unknown id", async () => {
    expect(await picked("7")).toBe(7);
    expect(await picked("3")).toBe(3);
    expect(await picked("99")).toBeUndefined();
  });

  it("refuses anything but a positive whole number", () => {
    for (const raw of ["0", "-1", "1.5", "abc", "1; drop table users"]) {
      expect(seedUserQuery(raw)).toHaveProperty("error");
    }
  });
});
