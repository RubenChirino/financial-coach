import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const schema = await import("@/db/schema");
const { asc, eq } = await import("drizzle-orm");
const { currentRates, ratePeriodsFor, setInterestRate } = await import("./rates");

const USER = 1;
const OTHER = 2;
const DAY1 = new Date("2026-12-01T09:00:00Z");
const DAY1_LATER = new Date("2026-12-01T18:00:00Z");
const DAY2 = new Date("2026-12-05T09:00:00Z");

let cash = 0;
let loan = 0;
let theirs = 0;

const history = (accountId: number) =>
  fixture.db
    .select({
      rateBps: schema.accountInterestRates.rateBps,
      catalogKey: schema.accountInterestRates.catalogKey,
      effectiveFrom: schema.accountInterestRates.effectiveFrom,
    })
    .from(schema.accountInterestRates)
    .where(eq(schema.accountInterestRates.accountId, accountId))
    .orderBy(asc(schema.accountInterestRates.effectiveFrom));

beforeEach(async () => {
  await fixture.client.executeMultiple(`
    DELETE FROM account_interest_rates; DELETE FROM accounts; DELETE FROM requisitions;
    DELETE FROM institutions; DELETE FROM users;
  `);
  await fixture.db.insert(schema.users).values([
    { id: USER, encryptionSalt: "a" },
    { id: OTHER, encryptionSalt: "b" },
  ]);
  const [inst] = await fixture.db
    .insert(schema.institutions)
    .values({ providerInstitutionId: "X", name: "Bank", country: "ES" })
    .returning({ id: schema.institutions.id });
  const req = async (userId: number) =>
    (
      await fixture.db
        .insert(schema.requisitions)
        .values({
          userId,
          institutionId: inst!.id,
          providerRequisitionId: "ENC",
          reference: `r${userId}`,
        })
        .returning({ id: schema.requisitions.id })
    )[0]!.id;
  const mine = await req(USER);
  const other = await req(OTHER);
  const add = async (userId: number, requisitionId: number, kind: "cash" | "loan") =>
    (
      await fixture.db
        .insert(schema.accounts)
        .values({ userId, requisitionId, providerAccountId: "ENC", name: kind, kind })
        .returning({ id: schema.accounts.id })
    )[0]!.id;
  cash = await add(USER, mine, "cash");
  loan = await add(USER, mine, "loan");
  theirs = await add(OTHER, other, "cash");
});

describe("setInterestRate", () => {
  it("keeps a history: one row per day, a later change replacing that day's", async () => {
    expect(await setInterestRate(USER, cash, 200, "wise-eur", DAY1)).toBe(true);
    expect(await setInterestRate(USER, cash, 232, "wise-eur", DAY1_LATER)).toBe(true);
    expect(await setInterestRate(USER, cash, 300, null, DAY2)).toBe(true);
    expect(await history(cash)).toEqual([
      { rateBps: 232, catalogKey: "wise-eur", effectiveFrom: new Date("2026-12-01T00:00:00Z") },
      { rateBps: 300, catalogKey: null, effectiveFrom: new Date("2026-12-05T00:00:00Z") },
    ]);
    expect(await ratePeriodsFor(USER)).toEqual(
      new Map([
        [
          cash,
          [
            { from: "2026-12-01", rateBps: 232 },
            { from: "2026-12-05", rateBps: 300 },
          ],
        ],
      ]),
    );
    expect(await currentRates(USER)).toEqual(new Map([[cash, { rateBps: 300, catalogKey: null }]]));
  });

  it("writes nothing for an unchanged rate or for clearing none", async () => {
    await setInterestRate(USER, cash, null, null, DAY1);
    expect(await history(cash)).toEqual([]);
    await setInterestRate(USER, cash, 200, null, DAY1);
    await setInterestRate(USER, cash, 200, null, DAY2);
    expect(await history(cash)).toHaveLength(1);
  });

  it("clears a rate from a later day on, and keeps what came before", async () => {
    await setInterestRate(USER, cash, 200, null, DAY1);
    await setInterestRate(USER, cash, null, "wise-eur", DAY2);
    expect((await history(cash)).map((r) => [r.rateBps, r.catalogKey])).toEqual([
      [200, null],
      [null, null],
    ]);
    expect(await currentRates(USER)).toEqual(new Map());
  });

  it("forgets a rate cleared the same day it was first set", async () => {
    await setInterestRate(USER, cash, 200, null, DAY1);
    await setInterestRate(USER, cash, null, null, DAY1_LATER);
    expect(await history(cash)).toEqual([]);
  });

  it("refuses a bank entry in a currency the account is no longer in", async () => {
    await fixture.db
      .update(schema.accounts)
      .set({ currency: "USD" })
      .where(eq(schema.accounts.id, cash));
    expect(await setInterestRate(USER, cash, 232, "wise-eur", DAY1)).toBe(false);
    expect(await history(cash)).toEqual([]);
    expect(await setInterestRate(USER, cash, 366, "wise-usd", DAY1)).toBe(true);
  });

  it("refuses another user's account, a rate on a debt, and rates out of range", async () => {
    expect(await setInterestRate(USER, theirs, 200, null, DAY1)).toBe(false);
    expect(await setInterestRate(USER, loan, 200, null, DAY1)).toBe(false);
    expect(await setInterestRate(USER, cash, 10_001, null, DAY1)).toBe(false);
    expect(await setInterestRate(USER, cash, -1, null, DAY1)).toBe(false);
    expect(await setInterestRate(USER, cash, 1.5, null, DAY1)).toBe(false);
    // Clearing works on any kind of the user's own accounts.
    expect(await setInterestRate(USER, loan, null, null, DAY1)).toBe(true);
    expect(await history(theirs)).toEqual([]);
    expect(await history(loan)).toEqual([]);
  });
});
