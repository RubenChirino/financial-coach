import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { accounts, institutions, recurringSubscriptions, requisitions, transactions, users } =
  await import("@/db/schema");
const { unlinkTransferAction } = await import("./actions");

const DAY = 86_400_000;
// One instant for every date, so the stored last charge is exactly a charge's.
const NOW = Date.now();
const daysAgo = (n: number) => new Date(NOW - n * DAY);
let restored = 0;

beforeAll(async () => {
  const { db } = fixture;
  await db.insert(users).values({ id: 1, encryptionSalt: "s" });
  await db
    .insert(institutions)
    .values({ id: 1, providerInstitutionId: "I", name: "Bank", country: "ES" });
  await db.insert(requisitions).values({
    id: 1,
    userId: 1,
    institutionId: 1,
    providerRequisitionId: "ENC",
    status: "linked",
    reference: "r",
  });
  await db
    .insert(accounts)
    .values({ id: 1, userId: 1, requisitionId: 1, providerAccountId: "ENC", name: "Main" });
  // A stopped monthly charge, older than detection looks; its newest one was
  // taken for a transfer.
  const rows = await db
    .insert(transactions)
    .values(
      [
        [400, 900],
        [370, 900],
        [340, 900],
        [310, 1_200],
      ].map(([days, cents], i) => ({
        userId: 1,
        accountId: 1,
        externalId: `c${i}`,
        bookingDate: daysAgo(days as number),
        amountCents: -(cents as number),
        currency: "EUR",
        merchantName: "Cloudbox",
        rawDescription: "Cloudbox",
        transferGroupId: days === 310 ? "g" : null,
      })),
    )
    .returning({ id: transactions.id });
  restored = rows[3]!.id;
  // Kept because the user paused it; built without the transfer.
  await db.insert(recurringSubscriptions).values({
    userId: 1,
    merchantName: "Cloudbox",
    seriesKey: "-cloudbox",
    averageAmountCents: 900,
    currency: "EUR",
    frequencyDays: 30,
    lastSeenAt: daysAgo(340),
    isActive: false,
    userStatus: "inactive",
  });
});

describe("unlinkTransferAction", () => {
  it("rebuilds a kept series with the charge it gives back", async () => {
    expect(await unlinkTransferAction(restored)).toEqual({ ok: true });
    const [row] = await fixture.db.select().from(recurringSubscriptions);
    // The latest three: 1,200, 900 and 900.
    expect(row?.averageAmountCents).toBe(1_000);
    expect(row?.lastSeenAt.getTime()).toBe(daysAgo(310).getTime());
    expect(row?.userStatus).toBe("inactive");
  });
});
