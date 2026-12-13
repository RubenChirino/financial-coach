import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const session = vi.hoisted(() => ({
  current: null as null | { userId: number; isGuest: boolean; encryptionKey: Buffer },
}));
vi.mock("@/lib/auth/session", () => ({ getCurrentSession: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { accounts, importBatches, institutions, requisitions, transactions, users } = await import(
  "@/db/schema"
);
const { and, desc, eq } = await import("drizzle-orm");
const { createManualAccountAction, updateManualAccountAction } = await import(
  "@/lib/accounts/manual"
);
const { deleteAccountAction } = await import("@/lib/accounts/actions");
const { listTransactionTargets } = await import("@/lib/accounts/targets");
const { listInstitutionGroups } = await import("@/lib/dashboard/summary");
const { ingestTransactions } = await import("@/lib/ingest/pipeline");
const { addManualTransactionAction } = await import("@/app/(app)/import/manual-transaction-action");
const { importCsvAction } = await import("./actions");
const { deleteImportBatch, listImportBatches } = await import("./batches");
const { rememberMapping } = await import("./mappings");

const HEADER = "date,amount,currency,merchant,description";
const file = (...rows: string[]) => [HEADER, ...rows].join("\n");
const SALARY = "2026-03-01,100.00,EUR,Acme,Salary";
const COFFEE = "2026-03-02,-20.00,EUR,Cafe,Coffee";
const NET = 8_000;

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
  session.current = { userId, isGuest: false, encryptionKey: Buffer.alloc(32, 7) };
});

async function account(balanceCents = 0, kind: "cash" | "loan" | "property" = "cash") {
  const res = await createManualAccountAction({
    name: "Shared",
    kind,
    balanceCents,
    currency: "EUR",
  });
  if (!res.accountId) throw new Error(res.error);
  return res.accountId;
}

const importInto = (accountId: number, text: string, updateBalance = true, force = false) =>
  importCsvAction(text, "auto", "bank.csv", force, { accountId, updateBalance });

async function inserted(...args: Parameters<typeof importInto>) {
  const res = await importInto(...args);
  if (!res.ok) throw new Error(res.error);
  return res.data.inserted;
}

const balanceOf = async (id: number) =>
  (await fixture.db.select().from(accounts).where(eq(accounts.id, id)))[0]?.balanceCents;
const rowsIn = async (id: number) =>
  (await fixture.db.select().from(transactions).where(eq(transactions.accountId, id))).length;

async function undoLast() {
  const [batch] = await fixture.db
    .select()
    .from(importBatches)
    .where(eq(importBatches.userId, userId))
    .orderBy(desc(importBatches.id))
    .limit(1);
  await deleteImportBatch(userId, batch!.id);
}

const entry = (accountId: number | null, date: string, amountCents: number, currency = "EUR") =>
  addManualTransactionAction({
    submissionId: crypto.randomUUID(),
    accountId,
    date,
    amountCents,
    currency,
    merchant: "",
    description: "Typed in",
    categoryId: null,
  });

describe("an account that starts empty", () => {
  it("is listed, and fills up from a file and by hand", async () => {
    const id = await account();
    const groups = await listInstitutionGroups(userId);
    expect(groups.flatMap((g) => g.accounts.map((a) => a.id))).toEqual([id]);
    expect(await listTransactionTargets(userId)).toMatchObject([
      { id, currency: "EUR", hasTransactions: false, bankKeepsBalance: false },
    ]);

    expect(await inserted(id, file(SALARY, COFFEE))).toBe(2);
    expect(await balanceOf(id)).toBe(NET);
    expect(await entry(id, "2026-03-03", -500)).toEqual({ ok: true });
    expect(await balanceOf(id)).toBe(NET - 500);
    expect(await rowsIn(id)).toBe(3);
    // Nothing was put anywhere else.
    expect(await listTransactionTargets(userId)).toHaveLength(1);
  });

  it("skips what it already has, and goes back to what was there on undo", async () => {
    const id = await account();
    await entry(id, "2026-03-03", -500);
    await inserted(id, file(SALARY, COFFEE));
    expect(await inserted(id, file(SALARY, COFFEE))).toBe(0);
    expect(await balanceOf(id)).toBe(NET - 500);
    await undoLast();
    expect(await balanceOf(id)).toBe(NET - 500);
    await undoLast();
    expect(await balanceOf(id)).toBe(-500);
  });

  it("keeps two accounts apart, even with the same file", async () => {
    const a = await account();
    const b = await account();
    await inserted(a, file(SALARY));
    expect(await inserted(b, file(SALARY))).toBe(1);
    expect([await balanceOf(a), await balanceOf(b)]).toEqual([10_000, 10_000]);
    expect((await listImportBatches(userId)).map((x) => x.accountName)).toEqual([
      "Shared",
      "Shared",
    ]);
  });
});

describe("an account with a balance typed in", () => {
  it("keeps it when the balance already includes the file, and after undoing", async () => {
    const id = await account(50_000);
    await inserted(id, file(SALARY, COFFEE), false);
    expect(await balanceOf(id)).toBe(50_000);
    await undoLast();
    expect(await balanceOf(id)).toBe(50_000);
    expect(await rowsIn(id)).toBe(0);
  });

  it("adds the file to it when asked, and takes it off on undo", async () => {
    const id = await account(50_000);
    await inserted(id, file(SALARY, COFFEE));
    expect(await balanceOf(id)).toBe(50_000 + NET);
    await undoLast();
    expect(await balanceOf(id)).toBe(50_000);
  });

  it("owes more after a purchase on a card", async () => {
    const id = await account(30_000, "loan");
    await inserted(id, file(COFFEE));
    expect(await balanceOf(id)).toBe(-32_000);
  });

  it("can't change currency once it has transactions", async () => {
    const id = await account();
    const edit = { name: "Shared", kind: "cash", balanceCents: 0 } as const;
    await inserted(id, file(SALARY));
    expect(await updateManualAccountAction(id, { ...edit, currency: "USD" })).toEqual({
      ok: false,
      error: "currencyInUse",
    });
    expect(await updateManualAccountAction(id, { ...edit, currency: "EUR" })).toMatchObject({
      ok: true,
    });
  });
});

describe("a file that states its balance", () => {
  const columns = "Fecha;Concepto;Importe";
  const statement = (balance: string) =>
    [`Saldo: ${balance}`, "", columns, "01/03/2026;Compra 20,00 EUR;-20,00"].join("\n");
  const remember = () =>
    rememberMapping(userId, statement("1.000,00 EUR"), {
      provider: "test",
      model: "test",
      spec: {
        delimiter: ";",
        headerLineIndex: 2,
        dateColumn: 0,
        dateFormat: "DD/MM/YYYY",
        amountMode: "single",
        amountColumn: 2,
        debitColumn: null,
        creditColumn: null,
        amountSign: "negative-out",
        decimalSeparator: ",",
        thousandsSeparator: ".",
        currencyColumn: -1,
        // A wrong guess: the file doesn't say, so the account's is used.
        defaultCurrency: "USD",
        merchantColumn: -1,
        descriptionColumn: 1,
        notes: "",
      },
    });

  it("takes it, and moves the balance back on undo", async () => {
    await remember();
    const id = await account(50_000);
    await inserted(id, statement("1.000,00 EUR"));
    expect(await balanceOf(id)).toBe(100_000);
    await undoLast();
    expect(await balanceOf(id)).toBe(50_000);
  });

  it("doesn't read one out of a transaction's text", async () => {
    await remember();
    const id = await account();
    await inserted(id, statement("no disponible"));
    expect(await balanceOf(id)).toBe(-2_000);
  });

  it("leaves a later statement's balance alone when an earlier import is undone", async () => {
    await remember();
    const id = await account();
    await inserted(id, file(SALARY));
    const [first] = await listImportBatches(userId);
    await inserted(id, statement("1.000,00 EUR"));
    await deleteImportBatch(userId, first!.id);
    expect(await balanceOf(id)).toBe(100_000);
  });
});

describe("what can't be chosen", () => {
  it("refuses someone else's account, a property and a missing one", async () => {
    const property = await account(100, "property");
    const theirs = await account();
    userId += 1;
    await fixture.db.insert(users).values({ id: userId, encryptionSalt: `s${userId}` });
    expect(await importInto(property, file(SALARY))).toMatchObject({ error: "invalidAccount" });
    session.current = { ...session.current!, userId };
    for (const id of [theirs, 999_999]) {
      expect(await importInto(id, file(SALARY))).toMatchObject({ error: "invalidAccount" });
      expect(await entry(id, "2026-03-01", -100)).toMatchObject({ error: "invalidAccount" });
    }
    expect(await rowsIn(theirs)).toBe(0);
  });

  it("refuses another currency, adding nothing", async () => {
    const id = await account();
    const res = await importInto(id, file(SALARY, "2026-03-01,-10.00,USD,Diner,Lunch"));
    expect(res).toMatchObject({ ok: false, error: "currencyMismatch" });
    expect(await entry(id, "2026-03-01", -100, "USD")).toMatchObject({ error: "invalidCurrency" });
    expect(await rowsIn(id)).toBe(0);
  });

  it("lets the account be deleted afterwards, and its import too", async () => {
    const id = await account();
    await inserted(id, file(SALARY));
    expect(await deleteAccountAction(id)).toEqual({ ok: true });
    expect(await listImportBatches(userId)).toMatchObject([{ accountName: null }]);
    await undoLast();
    expect(await listImportBatches(userId)).toEqual([]);
  });
});

describe("an account linked to a bank", () => {
  const bankRow = (externalId: string, day: string, amountCents: number) => ({
    externalId,
    bookingDate: new Date(`${day}T00:00:00Z`),
    amountCents,
    currency: "EUR",
    merchantName: null,
    rawDescription: `bank ${externalId}`,
  });
  const sync = (accountId: number, ...rows: ReturnType<typeof bankRow>[]) =>
    ingestTransactions({
      userId,
      source: "gocardless",
      accounts: [{ accountId, rows, balance: { mode: "set", cents: 70_000 }, readAt: new Date() }],
    });

  async function linked() {
    const [bank] = await fixture.db
      .insert(institutions)
      .values({ providerInstitutionId: `BANK_${userId}`, name: "Bank", country: "ES" })
      .returning({ id: institutions.id });
    const [consent] = await fixture.db
      .insert(requisitions)
      .values({
        userId,
        institutionId: bank!.id,
        provider: "gocardless",
        providerRequisitionId: "enc",
        status: "linked",
        reference: `ref-${userId}`,
      })
      .returning({ id: requisitions.id });
    const [row] = await fixture.db
      .insert(accounts)
      .values({
        userId,
        requisitionId: consent!.id,
        providerAccountId: "enc",
        name: "Checking",
        balanceCents: 70_000,
        currency: "EUR",
      })
      .returning({ id: accounts.id });
    return row!.id;
  }

  it("keeps the bank's balance and skips what the bank already brought", async () => {
    const id = await linked();
    await sync(id, bankRow("b1", "2026-03-02", -2_000));
    expect(await inserted(id, file(SALARY, COFFEE))).toBe(1);
    expect(await inserted(id, file(SALARY, COFFEE))).toBe(0);
    expect([await rowsIn(id), await balanceOf(id)]).toEqual([2, 70_000]);
    await undoLast();
    expect(await balanceOf(id)).toBe(70_000);
    // Asked to import duplicates too, it does.
    expect(await inserted(id, file(COFFEE), true, true)).toBe(1);
  });

  it("doesn't add the bank's copy of a row from a file or typed in", async () => {
    const id = await linked();
    await inserted(id, file(COFFEE));
    expect(await entry(id, "2026-03-05", -700)).toEqual({ ok: true });
    // Two of the same on a day are two: only one was typed in.
    const res = await sync(
      id,
      bankRow("b1", "2026-03-02", -2_000),
      bankRow("b2", "2026-03-05", -700),
      bankRow("b3", "2026-03-05", -700),
      bankRow("b4", "2026-03-09", -900),
    );
    expect(res.inserted).toBe(2);
    expect([await rowsIn(id), await balanceOf(id)]).toEqual([4, 70_000]);
    const typed = await fixture.db
      .select()
      .from(transactions)
      .where(and(eq(transactions.accountId, id), eq(transactions.amountCents, -700)));
    expect(typed).toHaveLength(2);
  });

  it("adds a typed transaction even when the bank has one like it", async () => {
    const id = await linked();
    await sync(id, bankRow("b1", "2026-03-05", -700));
    expect(await entry(id, "2026-03-05", -700)).toEqual({ ok: true });
    expect(await rowsIn(id)).toBe(2);
  });
});
