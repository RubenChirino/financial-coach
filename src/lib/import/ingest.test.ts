import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { transactions, users } = await import("@/db/schema");
const { and, eq } = await import("drizzle-orm");
const { parseCsv } = await import("./csv");
const { ensureImportedAccount, ensureManualAccount, importParsedRows } = await import("./ingest");
type ParsedCsvRow = import("./csv").ParsedCsvRow;

const KEY = Buffer.alloc(32, 7);
const USER_A = 1;
const USER_B = 2;
const USER_C = 3;

const sample = parseCsv(
  readFileSync(path.resolve(__dirname, "../../../docs/sample-transactions.csv"), "utf8"),
);

async function importFor(userId: number, rows: ParsedCsvRow[], forceReimport = false) {
  const { accountRowId } = await ensureImportedAccount({
    userId,
    encryptionKey: KEY,
    keySalt: "salt",
  });
  const res = await importParsedRows(rows, { userId, accountRowId, forceReimport });
  return { ...res, accountRowId };
}

async function countFor(userId: number): Promise<number> {
  const rows = await fixture.db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.userId, userId));
  return rows.length;
}

function row(i: number, overrides: Partial<ParsedCsvRow> = {}): ParsedCsvRow {
  return {
    lineNumber: i + 2,
    date: new Date(Date.UTC(2026, 0, 1 + (i % 300))),
    amountCents: -(100 + (i % 977)),
    currency: "EUR",
    merchant: `Shop ${i}`,
    description: `Card payment ${i}`,
    ...overrides,
  };
}

beforeAll(async () => {
  await fixture.db.insert(users).values([
    { id: USER_A, encryptionSalt: "salt" },
    { id: USER_B, encryptionSalt: "salt" },
    { id: USER_C, encryptionSalt: "salt" },
  ]);
});

describe("CSV import identity", () => {
  it("parses the bundled sample file", () => {
    expect(sample.headerError).toBeNull();
    expect(sample.rows.length).toBeGreaterThan(20);
  });

  it("gives every user all rows of the same file, and reports no foreign duplicates", async () => {
    const a = await importFor(USER_A, sample.rows);
    const b = await importFor(USER_B, sample.rows);
    expect(a.inserted).toBe(sample.rows.length);
    expect(b.inserted).toBe(sample.rows.length);
    expect(b.duplicates).toBe(0);
    expect(await countFor(USER_A)).toBe(sample.rows.length);
    expect(await countFor(USER_B)).toBe(sample.rows.length);
  });

  it("re-uploading the same file inserts nothing", async () => {
    const again = await importFor(USER_A, sample.rows);
    expect(again.inserted).toBe(0);
    expect(again.existingDuplicates).toBe(sample.rows.length);
    expect(await countFor(USER_A)).toBe(sample.rows.length);
  });

  it("keeps identical rows within one file as separate transactions", async () => {
    const coffee = row(0, { merchant: "Café", description: "Café", amountCents: -200 });
    const first = await importFor(USER_C, [coffee, { ...coffee, lineNumber: 3 }, row(1)]);
    expect(first.inserted).toBe(3);
    expect(first.intraBatchDuplicates).toBe(0);

    // Re-upload: all three dedupe. A later export with a third coffee that
    // day adds exactly one row.
    expect((await importFor(USER_C, [coffee, coffee, row(1)])).inserted).toBe(0);
    expect((await importFor(USER_C, [coffee, coffee, coffee, row(1)])).inserted).toBe(1);
  });

  it("force-reimport inserts every row again", async () => {
    const before = await countFor(USER_B);
    const forced = await importFor(USER_B, sample.rows, true);
    expect(forced.inserted).toBe(sample.rows.length);
    expect(await countFor(USER_B)).toBe(before + sample.rows.length);
  });

  it("imports 5,000 rows in one go (above SQLite's bound-variable limit for one INSERT)", async () => {
    const big = Array.from({ length: 5_000 }, (_, i) => row(i));
    const userId = 4;
    await fixture.db.insert(users).values({ id: userId, encryptionSalt: "salt" });
    const res = await importFor(userId, big);
    expect(res.inserted).toBe(5_000);
    expect(await countFor(userId)).toBe(5_000);
  }, 60_000);
});

describe("manual entries keep each account in one currency", () => {
  const USER = 42;

  beforeAll(async () => {
    await fixture.db.insert(users).values({ id: USER, encryptionSalt: "salt" });
  });

  it("makes one account when two first entries in a currency arrive at once", async () => {
    const OTHER = 43;
    await fixture.db.insert(users).values({ id: OTHER, encryptionSalt: "salt" });
    await ensureManualAccount({
      userId: OTHER,
      encryptionKey: KEY,
      keySalt: "salt",
      currency: "EUR",
    });
    const both = await Promise.all(
      [0, 1].map(() =>
        ensureManualAccount({
          userId: OTHER,
          encryptionKey: KEY,
          keySalt: "salt",
          currency: "CHF",
        }),
      ),
    );
    expect(both[0]?.accountRowId).toBe(both[1]?.accountRowId);
    const { accounts } = await import("@/db/schema");
    const chf = await fixture.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, OTHER), eq(accounts.currency, "CHF")));
    expect(chf).toHaveLength(1);
  });

  it("puts an entry in another currency in that currency's own account", async () => {
    const { accounts } = await import("@/db/schema");
    const ensure = (currency: string) =>
      ensureManualAccount({ userId: USER, encryptionKey: KEY, keySalt: "salt", currency });
    const eur = await ensure("EUR");
    const usd = await ensure("usd");
    expect(usd.accountRowId).not.toBe(eur.accountRowId);
    expect((await ensure("USD")).accountRowId).toBe(usd.accountRowId);
    expect((await ensure("EUR")).accountRowId).toBe(eur.accountRowId);

    const rows = await fixture.db
      .select({ id: accounts.id, name: accounts.name, currency: accounts.currency })
      .from(accounts)
      .where(eq(accounts.userId, USER));
    expect(
      rows.map((r) => [r.name, r.currency] as const).sort((a, b) => a[0].localeCompare(b[0])),
    ).toEqual([
      ["Imported Transactions", "EUR"],
      ["Imported Transactions · USD", "USD"],
    ]);
  });
});

describe("files imported before currencies had their own account", () => {
  const USER = 44;

  beforeAll(async () => {
    await fixture.db.insert(users).values({ id: USER, encryptionSalt: "salt" });
  });

  it("imports a USD file again into the shared account that already has its rows", async () => {
    const usd = [0, 1, 2].map((i) => row(i, { currency: "USD", merchant: `Diner ${i}` }));
    // How it went before: a USD file, then a EUR one, both in the shared account.
    const shared = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
    });
    await importParsedRows(usd, { userId: USER, accountRowId: shared.accountRowId });
    await importParsedRows([row(9)], { userId: USER, accountRowId: shared.accountRowId });

    const again = await ensureManualAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      currency: "USD",
    });
    expect(again.accountRowId).toBe(shared.accountRowId);
    const res = await importParsedRows(usd, { userId: USER, accountRowId: again.accountRowId });
    expect(res.inserted).toBe(0);
    expect(await countFor(USER)).toBe(4);
    // A currency it never had still gets its own account.
    const gbp = await ensureManualAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      currency: "GBP",
    });
    expect(gbp.accountRowId).not.toBe(shared.accountRowId);
  });
});

describe("imported accounts keep no plaintext IBAN", () => {
  const IBAN = "ES9121000418450200051332";
  const OTHER = "ES7921000813610123456789";
  const USER = 41;

  beforeAll(async () => {
    await fixture.db.insert(users).values({ id: USER, encryptionSalt: "salt" });
  });

  async function accountRow(id: number) {
    const { accounts } = await import("@/db/schema");
    const [r] = await fixture.db.select().from(accounts).where(eq(accounts.id, id));
    if (!r) throw new Error("no account");
    return r;
  }

  it("stores a masked name and a digest, and finds the account again by digest", async () => {
    const { decryptField, FIELD } = await import("@/lib/crypto");
    const first = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: IBAN,
    });
    const again = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: IBAN,
    });
    const other = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: OTHER,
    });
    expect(again.accountRowId).toBe(first.accountRowId);
    expect(other.accountRowId).not.toBe(first.accountRowId);

    const row = await accountRow(first.accountRowId);
    expect(row.name).toBe("ES91 •••• 1332");
    expect(row.name).not.toContain("2100");
    expect(row.ibanHash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(decryptField(row.providerAccountId, KEY, FIELD.accountRef)).toBe(IBAN);
  });

  it("adopts and masks an account named with the full IBAN (before masking)", async () => {
    const { accounts } = await import("@/db/schema");
    const legacyIban = "ES1000492352082414205416";
    const created = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: legacyIban,
    });
    await fixture.db
      .update(accounts)
      .set({ name: "ES 10 0049 2352 0824 1420 5416", ibanHash: null })
      .where(eq(accounts.id, created.accountRowId));

    const found = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: legacyIban,
    });
    expect(found.accountRowId).toBe(created.accountRowId);
    const row = await accountRow(found.accountRowId);
    expect(row.name).toBe("ES10 •••• 5416");
    expect(row.ibanHash).not.toBeNull();
  });

  it("adopts an account masked by the script (no digest yet)", async () => {
    const { accounts } = await import("@/db/schema");
    const iban = "ES6621000418401234567891";
    const created = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban,
    });
    await fixture.db
      .update(accounts)
      .set({ ibanHash: null })
      .where(eq(accounts.id, created.accountRowId));

    const found = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban,
    });
    expect(found.accountRowId).toBe(created.accountRowId);
    expect((await accountRow(found.accountRowId)).ibanHash).not.toBeNull();
  });

  it("never adopts another IBAN's account that only shares the masked name", async () => {
    const { accounts } = await import("@/db/schema");
    // Synthetic numbers that both mask to "ES13 •••• 1234".
    const a = "ES1321000000610000001234";
    const b = "ES1321000010310000001234";
    const first = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: a,
    });
    await fixture.db
      .update(accounts)
      .set({ ibanHash: null })
      .where(eq(accounts.id, first.accountRowId));

    const other = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: b,
    });
    expect(other.accountRowId).not.toBe(first.accountRowId);
    expect((await accountRow(first.accountRowId)).ibanHash).toBeNull();

    const again = await ensureImportedAccount({
      userId: USER,
      encryptionKey: KEY,
      keySalt: "salt",
      iban: a,
    });
    expect(again.accountRowId).toBe(first.accountRowId);
    expect((await accountRow(first.accountRowId)).ibanHash).not.toBe(
      (await accountRow(other.accountRowId)).ibanHash,
    );
  });
});
