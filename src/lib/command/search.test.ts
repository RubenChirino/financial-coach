import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/investments/config", () => ({ investEnabled: () => false }));

const { accounts, goals, institutions, requisitions, transactions, users } = await import(
  "@/db/schema"
);
const { searchCommands } = await import("./search");

const USER = 1;
const OTHER = 2;

async function seedUser(userId: number, merchant: string, goal: string) {
  await fixture.db.insert(users).values({ id: userId, encryptionSalt: `s${userId}` });
  const [inst] = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: `I${userId}`, name: "Bank", logoUrl: null, country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await fixture.db
    .insert(requisitions)
    .values({
      userId,
      institutionId: inst!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: `r${userId}`,
      link: null,
    })
    .returning({ id: requisitions.id });
  const [acc] = await fixture.db
    .insert(accounts)
    .values({
      userId,
      requisitionId: req!.id,
      providerAccountId: "ENC",
      ibanLast4: "1234",
      name: `Café account ${userId}`,
      ownerName: null,
      balanceCents: 10_000,
      currency: "EUR",
    })
    .returning({ id: accounts.id });
  await fixture.db.insert(transactions).values({
    userId,
    accountId: acc!.id,
    externalId: `t${userId}`,
    bookingDate: new Date("2026-11-03T10:00:00Z"),
    amountCents: -450,
    currency: "EUR",
    merchantName: merchant,
    rawDescription: merchant,
    categoryId: null,
    needsReview: false,
  });
  await fixture.db.insert(goals).values({ userId, title: goal, targetCents: 100_000 });
}

beforeAll(async () => {
  await seedUser(USER, "Café Central", "Café machine");
  await seedUser(OTHER, "Café Other", "Café trip");
});

describe("searchCommands", () => {
  it("finds only the user's own rows, case and accents aside for names", async () => {
    const r = await searchCommands(USER, "CAFE", "en");
    expect(r.accounts.map((a) => a.label)).toEqual(["Café account 1"]);
    expect(r.goals.map((g) => g.label)).toEqual(["Café machine"]);
    expect(r.holdings).toEqual([]);
  });

  it("matches transactions as the list's search does: case aside, accents kept", async () => {
    expect((await searchCommands(USER, "CAFÉ", "en")).transactions.map((t) => t.label)).toEqual([
      "Café Central",
    ]);
    // "Search all transactions" would find none either.
    expect((await searchCommands(USER, "cafe", "en")).transactions).toEqual([]);
  });

  it("links a transaction to its day and account, never to what was typed", async () => {
    const [tx] = (await searchCommands(USER, "central", "en")).transactions;
    expect(tx?.href).toMatch(/^\/transactions\?accountId=\d+&dates=2026-11-03$/);
    expect(tx?.href).not.toContain("central");
  });

  it("finds a goal past the first two hundred", async () => {
    const many = Array.from({ length: 205 }, (_, i) => ({
      userId: 3,
      title: `Goal ${String(i).padStart(3, "0")}`,
      targetCents: 1_000,
    }));
    await fixture.db.insert(users).values({ id: 3, encryptionSalt: "c" });
    await fixture.db.insert(goals).values(many);
    expect((await searchCommands(3, "Goal 204", "en")).goals[0]?.label).toBe("Goal 204");
  });

  it("returns nothing for an empty query", async () => {
    const r = await searchCommands(USER, "  ", "en");
    expect(Object.values(r).flat()).toEqual([]);
  });
});
