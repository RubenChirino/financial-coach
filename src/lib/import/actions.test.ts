import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const session = vi.hoisted(() => ({
  current: null as null | {
    userId: number;
    isGuest: boolean;
    encryptionKey: Buffer;
    keySalt: string;
  },
}));
vi.mock("@/lib/auth/session", () => ({ getCurrentSession: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { accounts, importBatches, transactions, users } = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { importCsvAction } = await import("./actions");

const HEADER = "date,amount,currency,merchant,description";
const USD = "2026-03-01,-10.00,USD,Diner,Lunch";
const EUR = "2026-03-02,-20.00,EUR,Cafe,Coffee";
const file = (...rows: string[]) => [HEADER, ...rows].join("\n");

let userId = 0;
beforeAll(() => {
  // Nothing goes online.
  vi.stubGlobal("fetch", async () => {
    throw new Error("offline");
  });
});
beforeEach(async () => {
  userId += 1;
  await fixture.db.insert(users).values({ id: userId, encryptionSalt: `s${userId}` });
  session.current = {
    userId,
    isGuest: false,
    encryptionKey: Buffer.alloc(32, 7),
    keySalt: `s${userId}`,
  };
});

async function imported(text: string) {
  const res = await importCsvAction(text, "strict");
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

const byCurrency = async () =>
  (
    await fixture.db
      .select({ currency: accounts.currency, cents: accounts.balanceCents })
      .from(accounts)
      .where(eq(accounts.userId, userId))
  )
    .map((a) => [a.currency, a.cents])
    .sort();

describe("importing a file without an IBAN", () => {
  it("puts each currency's rows in its own account, whatever their order", async () => {
    await imported(file(EUR)); // the shared account is in EUR
    const first = await imported(file(USD, EUR));
    expect([first.parsed, first.inserted, first.duplicates]).toEqual([2, 1, 1]);
    expect((await imported(file(EUR, USD))).inserted).toBe(0);
    expect(await byCurrency()).toEqual([
      ["EUR", -2_000],
      ["USD", -1_000],
    ]);
    // Each row is in the account of its currency, and both in one import.
    const rows = await fixture.db
      .select({ tx: transactions.currency, account: accounts.currency })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(eq(transactions.userId, userId));
    expect(rows.every((r) => r.tx === r.account)).toBe(true);
    const batches = await fixture.db
      .select({ id: importBatches.id })
      .from(importBatches)
      .where(eq(importBatches.userId, userId));
    expect(batches).toHaveLength(3);
  });

  it("leaves a legacy account's balance alone when the file's is in another currency", async () => {
    await imported(file(EUR));
    const [account] = await fixture.db.select().from(accounts).where(eq(accounts.userId, userId));
    // From before each currency had an account: dollars in the one in euros.
    await fixture.db
      .update(accounts)
      .set({ balanceCents: 100_000 })
      .where(eq(accounts.id, account!.id));
    await fixture.db.insert(transactions).values({
      userId,
      accountId: account!.id,
      externalId: "legacy-usd",
      bookingDate: new Date("2026-02-01T00:00:00Z"),
      amountCents: -3_000,
      currency: "USD",
      rawDescription: "Old",
    });
    await imported(file(USD));
    await imported(file(USD));
    expect(await byCurrency()).toEqual([["EUR", 100_000]]);
  });

  it("imports every row again when forced, in the same accounts", async () => {
    await imported(file(USD, EUR));
    const again = await importCsvAction(file(EUR, USD), "strict", undefined, true);
    expect(again.ok && again.data.inserted).toBe(2);
    expect(await byCurrency()).toEqual([
      ["EUR", -4_000],
      ["USD", -2_000],
    ]);
  });
});
