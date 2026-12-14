import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const USER = 1;
let guest = false;
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({
    userId: USER,
    encryptionKey: Buffer.alloc(32, 7),
    createdAt: 0,
    lastActivityAt: 0,
    isGuest: guest,
  }),
}));

const schema = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const {
  createManualAccountAction,
  setAccountInterestAction,
  setAccountPurposeAction,
  updateManualAccountAction,
} = await import("./manual");
const { currentRates } = await import("@/lib/interest/rates");
const { setDebtPlanMonthlyAction } = await import("@/lib/debts/actions");

const read = async (id: number) => {
  const [row] = await fixture.db.select().from(schema.accounts).where(eq(schema.accounts.id, id));
  return row;
};

const cash = { name: "Rainy day", kind: "cash", balanceCents: 300_000, currency: "EUR" } as const;
const debt = { name: "Card", kind: "loan", balanceCents: 120_000, currency: "EUR" } as const;

/** A EUR/USD rate stored today keeps a save in dollars from fetching anything. */
const storeUsdRate = () =>
  fixture.db.insert(schema.investFxRates).values({
    base: "EUR",
    quote: "USD",
    day: new Date().toISOString().slice(0, 10),
    rate: 1.1,
  });

beforeEach(async () => {
  guest = false;
  await fixture.client.executeMultiple(`
    DELETE FROM balance_history; DELETE FROM account_interest_rates; DELETE FROM accounts;
    DELETE FROM requisitions;
    DELETE FROM institutions; DELETE FROM users; DELETE FROM invest_fx_rates;
  `);
  await fixture.db.insert(schema.users).values({ id: USER, encryptionSalt: "a" });
});

describe("manual accounts with a purpose or a debt", () => {
  it("stores the purpose of a money account and the terms of a debt", async () => {
    const saved = await createManualAccountAction({ ...cash, purpose: "emergency" });
    expect(await read(saved.accountId!)).toMatchObject({
      purpose: "emergency",
      debtRateBps: null,
      isManual: true,
    });
    const owed = await createManualAccountAction({
      ...debt,
      debtRateBps: 2_190,
      debtMinPaymentCents: 4_000,
    });
    // Debts are stored negative so net worth subtracts them.
    expect(await read(owed.accountId!)).toMatchObject({
      balanceCents: -120_000,
      debtRateBps: 2_190,
      debtMinPaymentCents: 4_000,
      purpose: null,
    });
  });

  it("clears what doesn't apply when the kind changes", async () => {
    const { accountId } = await createManualAccountAction({
      ...debt,
      debtRateBps: 500,
      debtMinPaymentCents: 1_000,
    });
    await updateManualAccountAction(accountId!, { ...cash, purpose: "savings", debtRateBps: 500 });
    expect(await read(accountId!)).toMatchObject({
      kind: "cash",
      purpose: "savings",
      debtRateBps: null,
      debtMinPaymentCents: null,
      balanceCents: 300_000,
    });
  });

  it("rejects a rate over 100%, a negative minimum and an unknown purpose", async () => {
    expect(await createManualAccountAction({ ...debt, debtRateBps: 10_001 })).toMatchObject({
      ok: false,
      error: "invalidRate",
    });
    expect(await createManualAccountAction({ ...debt, debtMinPaymentCents: -1 })).toMatchObject({
      ok: false,
      error: "invalidMinPayment",
    });
    expect(
      await createManualAccountAction({ ...cash, purpose: "holidays" as "savings" }),
    ).toMatchObject({ ok: false, error: "invalidPurpose" });
  });
});

describe("interest on manual accounts", () => {
  const rateOf = async (id: number) => (await currentRates(USER)).get(id) ?? null;

  it("stores the rate and the bank it came from, and clears them", async () => {
    await storeUsdRate();
    const { accountId } = await createManualAccountAction({
      ...cash,
      currency: "USD",
      interestRateBps: 366,
      interestCatalogKey: "wise-usd",
    });
    expect(await rateOf(accountId!)).toEqual({ rateBps: 366, catalogKey: "wise-usd" });
    await updateManualAccountAction(accountId!, {
      ...cash,
      currency: "USD",
      interestRateBps: null,
    });
    expect(await rateOf(accountId!)).toBeNull();
  });

  it("drops a bank in another currency, keeping the typed rate", async () => {
    const { accountId } = await createManualAccountAction({
      ...cash,
      interestRateBps: 366,
      interestCatalogKey: "wise-usd",
    });
    expect(await rateOf(accountId!)).toEqual({ rateBps: 366, catalogKey: null });
  });

  it("stops the interest when the account is no longer a money account", async () => {
    const { accountId } = await createManualAccountAction({ ...cash, interestRateBps: 200 });
    await updateManualAccountAction(accountId!, { ...debt, interestRateBps: 200 });
    expect(await rateOf(accountId!)).toBeNull();
  });

  it("saves the account and its rate together, or neither", async () => {
    const { accountId } = await createManualAccountAction({ ...cash, interestRateBps: 200 });
    await fixture.client.execute(`CREATE TRIGGER refuse_rates
      BEFORE INSERT ON account_interest_rates BEGIN SELECT RAISE(ABORT, 'refused'); END`);
    try {
      await expect(createManualAccountAction({ ...cash, interestRateBps: 300 })).rejects.toThrow();
      await expect(
        updateManualAccountAction(accountId!, { ...cash, name: "Renamed", interestRateBps: 300 }),
      ).rejects.toThrow();
    } finally {
      await fixture.client.execute("DROP TRIGGER refuse_rates");
    }
    const left = await fixture.db.select().from(schema.accounts);
    expect(left.map((a) => [a.id, a.name, a.kind])).toEqual([[accountId, cash.name, "cash"]]);
    expect(await rateOf(accountId!)).toEqual({ rateBps: 200, catalogKey: null });
  });

  it("doesn't touch the rate of an account it refuses to edit", async () => {
    const { accountId } = await createManualAccountAction({ ...cash, interestRateBps: 200 });
    await fixture.db.update(schema.accounts).set({ isManual: false });
    expect(await updateManualAccountAction(accountId!, cash)).toMatchObject({
      error: "invalidAccount",
    });
    expect(await rateOf(accountId!)).toEqual({ rateBps: 200, catalogKey: null });
  });

  it("rejects a rate out of range and an unknown bank", async () => {
    expect(await createManualAccountAction({ ...cash, interestRateBps: 10_001 })).toMatchObject({
      ok: false,
      error: "invalidInterestRate",
    });
    expect(
      await createManualAccountAction({ ...cash, interestRateBps: 100, interestCatalogKey: "x" }),
    ).toMatchObject({ ok: false, error: "invalidInterestBank" });
  });

  it("refuses to edit an account that isn't the user's manual one", async () => {
    expect(await updateManualAccountAction(999, cash)).toMatchObject({
      ok: false,
      error: "invalidAccount",
    });
  });
});

describe("setAccountInterestAction", () => {
  it("sets, changes and clears the rate of a money account, and refuses a debt", async () => {
    const { accountId } = await createManualAccountAction(cash);
    expect(
      await setAccountInterestAction(accountId!, { rateBps: 232, catalogKey: "wise-eur" }),
    ).toMatchObject({ ok: true });
    expect((await currentRates(USER)).get(accountId!)).toEqual({
      rateBps: 232,
      catalogKey: "wise-eur",
    });
    await setAccountInterestAction(accountId!, { rateBps: null, catalogKey: null });
    expect((await currentRates(USER)).has(accountId!)).toBe(false);

    const owed = await createManualAccountAction(debt);
    expect(
      await setAccountInterestAction(owed.accountId!, { rateBps: 200, catalogKey: null }),
    ).toMatchObject({ ok: false, error: "invalidAccount" });
  });

  it("refuses a bank in another currency, a bad rate, and guests", async () => {
    const { accountId } = await createManualAccountAction(cash);
    expect(
      await setAccountInterestAction(accountId!, { rateBps: 366, catalogKey: "wise-usd" }),
    ).toMatchObject({ ok: false, error: "invalidInterestBank" });
    expect(
      await setAccountInterestAction(accountId!, { rateBps: -5, catalogKey: null }),
    ).toMatchObject({ ok: false, error: "invalidInterestRate" });
    guest = true;
    expect(
      await setAccountInterestAction(accountId!, { rateBps: 100, catalogKey: null }),
    ).toMatchObject({ ok: false, error: "guestReadOnly" });
  });
});

describe("setAccountPurposeAction", () => {
  it("sets and clears the purpose of a money account, and refuses a debt", async () => {
    const { accountId } = await createManualAccountAction(cash);
    expect(await setAccountPurposeAction(accountId!, "savings")).toMatchObject({ ok: true });
    expect((await read(accountId!))?.purpose).toBe("savings");
    await setAccountPurposeAction(accountId!, null);
    expect((await read(accountId!))?.purpose).toBeNull();

    const owed = await createManualAccountAction(debt);
    expect(await setAccountPurposeAction(owed.accountId!, "savings")).toMatchObject({
      ok: false,
      error: "invalidAccount",
    });
  });

  it("is refused to guests", async () => {
    const { accountId } = await createManualAccountAction(cash);
    guest = true;
    expect(await setAccountPurposeAction(accountId!, "savings")).toMatchObject({
      ok: false,
      error: "guestReadOnly",
    });
  });
});

describe("setDebtPlanMonthlyAction", () => {
  const chosen = async () =>
    (
      await fixture.db
        .select({ cents: schema.users.debtPlanMonthlyCents })
        .from(schema.users)
        .where(eq(schema.users.id, USER))
    )[0]?.cents;

  it("stores the user's own amount and goes back to the suggestion on null", async () => {
    expect(await setDebtPlanMonthlyAction(25_000)).toEqual({ ok: true });
    expect(await chosen()).toBe(25_000);
    await setDebtPlanMonthlyAction(null);
    expect(await chosen()).toBeNull();
  });

  it("rejects amounts that aren't whole non-negative cents, and guests", async () => {
    for (const bad of [-1, 1.5, Number.NaN]) {
      expect(await setDebtPlanMonthlyAction(bad)).toMatchObject({ error: "invalidAmount" });
    }
    guest = true;
    expect(await setDebtPlanMonthlyAction(1_000)).toMatchObject({ error: "guestReadOnly" });
    expect(await chosen()).toBeNull();
  });
});

describe("manual accounts in another currency", () => {
  it("stores the account's own currency, upper-cased", async () => {
    await storeUsdRate();
    const saved = await createManualAccountAction({ ...cash, currency: "usd" });
    expect(saved.ok).toBe(true);
    expect(await read(saved.accountId!)).toMatchObject({ currency: "USD", balanceCents: 300_000 });
  });

  it("refuses a currency there is no exchange rate for", async () => {
    expect(await createManualAccountAction({ ...cash, currency: "XYZ" })).toEqual({
      ok: false,
      error: "invalidCurrency",
    });
  });
});

describe("a person removed while the request was under way", () => {
  it("gets the signed-out answer and no account", async () => {
    await fixture.db.delete(schema.users).where(eq(schema.users.id, USER));
    expect(await createManualAccountAction(cash)).toEqual({ ok: false, error: "unauthenticated" });
    expect(await fixture.db.select().from(schema.accounts)).toEqual([]);
    expect(await fixture.db.select().from(schema.requisitions)).toEqual([]);
  });
});
