import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/investments/config", () => ({ investEnabled: () => false, marketData: () => null }));
vi.mock("@/lib/recap/data", async (original) => {
  const real = await original<typeof import("@/lib/recap/data")>();
  return { ...real, getMonthlyRecap: vi.fn(real.getMonthlyRecap) };
});

const { accounts, institutions, requisitions, transactions, users } = await import("@/db/schema");
const { getMonthlyRecap } = await import("@/lib/recap/data");
const { getHomeData } = await import("./data");

const USER = 1;
const now = new Date();
const monthsAgo = (n: number, day: number) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, day, 12));
const account = (id: number, over: Partial<typeof accounts.$inferInsert> = {}) => ({
  id,
  userId: USER,
  requisitionId: 1,
  providerAccountId: `ENC-${id}`,
  name: `A${id}`,
  currency: "EUR",
  balanceCents: 600_000,
  purpose: "emergency" as const,
  ...over,
});

beforeAll(async () => {
  // Nothing goes online: GBP has no stored rate.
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
  await db.insert(accounts).values(account(1));
  await db.insert(transactions).values(
    [1, 2, 3].map((n) => ({
      userId: USER,
      accountId: 1,
      externalId: `t${n}`,
      bookingDate: monthsAgo(n, 10),
      amountCents: -200_000,
      currency: "EUR",
      rawDescription: "Rent",
    })),
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("works out the recap's net worth and the cushion only from complete figures", async () => {
  const complete = await getHomeData(USER, "en");
  expect(complete.recap?.netWorth).toMatchObject({ startCents: 800_000, endCents: 600_000 });
  expect(complete.emergencyMonths).toBe(3);

  // First recorded today: its balance last month is a guess.
  await fixture.db.insert(accounts).values(account(2, { purpose: "savings" }));
  const backfilled = await getHomeData(USER, "en");
  expect(backfilled.recap).not.toBeNull();
  expect(backfilled.recap?.netWorth).toBeNull();
  expect(backfilled.backfilled).toBe(true);

  // Part of the emergency fund has no rate.
  await fixture.db.insert(accounts).values(account(3, { currency: "GBP" }));
  expect((await getHomeData(USER, "en")).emergencyMonths).toBeNull();
});

it("still loads when the recap can't be read", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(getMonthlyRecap).mockRejectedValueOnce(new Error("busy"));
  const home = await getHomeData(USER, "en");
  expect(home.recap).toBeNull();
  expect(home.groups.length).toBeGreaterThan(0);
});
