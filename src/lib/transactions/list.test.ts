import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
await fixture.client.execute(
  "INSERT INTO users (id, encryption_salt) VALUES (1, 's'), (2, 's'), (3, 's'), (4, 's')",
);
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
// Totals convert other currencies at stored rates; never reach the ECB here.
vi.mock("@/lib/investments/fx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/investments/fx")>()),
  syncFxRates: vi.fn(async () => 0),
}));

const { accounts, institutions, investFxRates, requisitions, transactions } = await import(
  "@/db/schema"
);
const { getTransactionTotals, listTransactions } = await import("./list");
type Filters = import("./list").TransactionFilters;

const USER_A = 1;
const USER_B = 2;

/** Deterministic PRNG so a failure reproduces exactly. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function createAccount(userId: number, name: string): Promise<number> {
  const inst = await fixture.db
    .insert(institutions)
    .values({
      providerInstitutionId: `INST-${userId}-${name}`,
      name: `Bank ${name}`,
      country: "ES",
    })
    .returning({ id: institutions.id });
  const req = await fixture.db
    .insert(requisitions)
    .values({
      userId,
      institutionId: inst[0]!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: `ref-${userId}-${name}`,
    })
    .returning({ id: requisitions.id });
  const acc = await fixture.db
    .insert(accounts)
    .values({ userId, requisitionId: req[0]!.id, providerAccountId: "ENC", name })
    .returning({ id: accounts.id });
  return acc[0]!.id;
}

let accountA1 = 0;
let accountA2 = 0;

beforeAll(async () => {
  accountA1 = await createAccount(USER_A, "a1");
  accountA2 = await createAccount(USER_A, "a2");
  const accountB = await createAccount(USER_B, "b");

  // 230 rows for user A over only 6 distinct days → every page boundary falls
  // inside a run of identical booking dates, the case the old `<=` cursor broke.
  const rand = mulberry32(42);
  const day = (n: number) => new Date(Date.UTC(2026, 9, 1 + n));
  const rows = [];
  for (let i = 0; i < 230; i++) {
    rows.push({
      userId: USER_A,
      accountId: rand() < 0.5 ? accountA1 : accountA2,
      externalId: `a-${i}`,
      bookingDate: day(Math.floor(rand() * 6)),
      amountCents: -Math.floor(rand() * 10_000) - 1,
      currency: "EUR",
      merchantName: rand() < 0.3 ? "Mercadona" : `Shop ${i % 17}`,
      rawDescription: `Compra ${i}`,
      needsReview: rand() < 0.4,
    });
  }
  // User B shares the same dates; none of these may ever leak into A's pages.
  for (let i = 0; i < 40; i++) {
    rows.push({
      userId: USER_B,
      accountId: accountB,
      externalId: `b-${i}`,
      bookingDate: day(i % 6),
      amountCents: -100,
      currency: "EUR",
      merchantName: "Mercadona",
      rawDescription: `Compra B ${i}`,
      needsReview: true,
    });
  }
  await fixture.db.insert(transactions).values(rows);
});

/** Walk every page with a given page size, returning the ids in order. */
async function paginate(filters: Filters, pageSize: number): Promise<number[]> {
  const ids: number[] = [];
  let cursor: { bookingDate: number; id: number } | null = null;
  for (let guard = 0; guard < 1000; guard++) {
    const page = await listTransactions({ userId: USER_A, ...filters, cursor, limit: pageSize });
    ids.push(...page.rows.map((r) => r.id));
    if (!page.nextCursor) return ids;
    cursor = page.nextCursor;
  }
  throw new Error("pagination did not terminate");
}

async function everything(filters: Filters): Promise<number[]> {
  const all = await listTransactions({ userId: USER_A, ...filters, limit: 10_000 });
  expect(all.nextCursor).toBeNull();
  return all.rows.map((r) => r.id);
}

describe("listTransactions keyset pagination", () => {
  const filterSets: [string, () => Filters][] = [
    ["no filters", () => ({})],
    ["search query", () => ({ query: "mercadona" })],
    ["needs review", () => ({ needsReviewOnly: true })],
    ["one account", () => ({ accountId: accountA2 })],
    ["picked days", () => ({ dates: ["2026-10-02", "2026-10-04"], needsReviewOnly: true })],
    [
      "account + review + query",
      () => ({ accountId: accountA1, needsReviewOnly: true, query: "shop" }),
    ],
  ];

  for (const [label, makeFilters] of filterSets) {
    it(`concatenated pages equal the full ordered list (${label})`, async () => {
      const filters = makeFilters();
      const expected = await everything(filters);
      expect(expected.length).toBeGreaterThan(0);
      for (const pageSize of [1, 2, 3, 7, 10, 50, 229, 230, 231]) {
        const got = await paginate(filters, pageSize);
        expect(new Set(got).size).toBe(got.length); // no repeats
        expect(got).toEqual(expected); // no gaps, same order
      }
    });
  }

  it("orders by booking date then id, both descending", async () => {
    const all = await listTransactions({ userId: USER_A, limit: 10_000 });
    for (let i = 1; i < all.rows.length; i++) {
      const prev = all.rows[i - 1]!;
      const cur = all.rows[i]!;
      const prevKey = [prev.bookingDate.getTime(), prev.id];
      const curKey = [cur.bookingDate.getTime(), cur.id];
      expect(
        prevKey[0]! > curKey[0]! || (prevKey[0] === curKey[0] && prevKey[1]! > curKey[1]!),
      ).toBe(true);
    }
  });

  it("returns no cursor when the last page is exactly full", async () => {
    const total = (await everything({})).length;
    const page = await listTransactions({ userId: USER_A, limit: total });
    expect(page.rows).toHaveLength(total);
    expect(page.nextCursor).toBeNull();
  });

  it("loads one day in one account whole, where a ⌘K result links", async () => {
    // 60 rows on one day in their own account: past the 50-row page, so a
    // chosen row there would otherwise be on page two.
    const busy = await createAccount(USER_A, "busy");
    const day = "2026-11-03";
    await fixture.db.insert(transactions).values(
      Array.from({ length: 60 }, (_, i) => ({
        userId: USER_A,
        accountId: busy,
        externalId: `busy-${i}`,
        bookingDate: new Date(`${day}T00:00:00Z`),
        amountCents: -100 - i,
        currency: "EUR",
        merchantName: `Busy ${i}`,
        rawDescription: `Busy ${i}`,
        needsReview: false,
      })),
    );
    const one = await listTransactions({ userId: USER_A, accountId: busy, dates: [day] });
    expect(one.rows).toHaveLength(60);
    expect(one.nextCursor).toBeNull();
    // The same day across every account keeps the usual page.
    const all = await listTransactions({ userId: USER_A, dates: [day] });
    expect(all.rows).toHaveLength(50);
    expect(all.nextCursor).not.toBeNull();
    await fixture.db.delete(transactions).where(eq(transactions.accountId, busy));
  });

  it("never returns another user's rows", async () => {
    const ids = await paginate({}, 7);
    const ownerRows = await fixture.db
      .select({ id: transactions.id, userId: transactions.userId })
      .from(transactions);
    const owner = new Map(ownerRows.map((r) => [r.id, r.userId]));
    expect(ids.every((id) => owner.get(id) === USER_A)).toBe(true);
    expect(ids).toHaveLength(230);
  });
});

describe("getTransactionTotals", () => {
  const USER_C = 3;
  let accountC = 0;

  beforeAll(async () => {
    accountC = await createAccount(USER_C, "c");
    const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + n));
    const base = { userId: USER_C, accountId: accountC, currency: "EUR", needsReview: false };
    await fixture.db.insert(transactions).values([
      {
        ...base,
        externalId: "c-1",
        bookingDate: day(0),
        amountCents: 250_000,
        merchantName: "Salary",
        rawDescription: "Nomina",
      },
      {
        ...base,
        externalId: "c-2",
        bookingDate: day(1),
        amountCents: -4_520,
        merchantName: "Mercadona",
        rawDescription: "Compra",
      },
      {
        ...base,
        externalId: "c-3",
        bookingDate: day(2),
        amountCents: -1_099,
        merchantName: "Spotify",
        rawDescription: "Suscripcion",
      },
      // One leg of an internal transfer: neither income nor spending.
      {
        ...base,
        externalId: "c-4",
        bookingDate: day(3),
        amountCents: -50_000,
        merchantName: null,
        rawDescription: "Traspaso",
        transferGroupId: "t-1",
      },
    ]);
  });

  it("sums every matching row, leaving out transfers", async () => {
    const totals = await getTransactionTotals({ userId: USER_C });
    expect(totals).toEqual({
      inCents: 250_000,
      outCents: 5_619,
      netCents: 244_381,
      currency: "EUR",
      unconverted: [],
      rates: {},
      count: 4,
    });
  });

  it("applies the same filters as the listing", async () => {
    const totals = await getTransactionTotals({ userId: USER_C, query: "mercadona" });
    expect(totals.inCents).toBe(0);
    expect(totals.outCents).toBe(4_520);
  });

  it("covers more than the first page", async () => {
    const filters = { query: "mercadona" };
    const all = await listTransactions({ userId: USER_A, ...filters, limit: 10_000 });
    const firstPage = await listTransactions({ userId: USER_A, ...filters });
    expect(firstPage.nextCursor).not.toBeNull();
    const expectedOut = all.rows.reduce((acc, r) => acc - r.amountCents, 0);
    const totals = await getTransactionTotals({ userId: USER_A, ...filters });
    expect(totals.outCents).toBe(expectedOut);
    expect(totals.inCents).toBe(0);
  });

  it("is empty for a user with no rows", async () => {
    const totals = await getTransactionTotals({ userId: 99 });
    expect(totals).toEqual({
      inCents: 0,
      outCents: 0,
      netCents: 0,
      currency: "EUR",
      unconverted: [],
      rates: {},
      count: 0,
    });
  });

  describe("other currencies and literal search characters", () => {
    const USER_D = 4;

    beforeAll(async () => {
      const accountD = await createAccount(USER_D, "d");
      const base = { userId: USER_D, accountId: accountD, needsReview: false };
      const day = new Date(Date.UTC(2026, 10, 10));
      await fixture.db.insert(transactions).values([
        {
          ...base,
          externalId: "d-1",
          bookingDate: day,
          amountCents: -1_000,
          currency: "EUR",
          merchantName: "Shop",
          rawDescription: "Compra",
        },
        {
          ...base,
          externalId: "d-2",
          bookingDate: day,
          amountCents: -500,
          currency: "EUR",
          merchantName: "Cashback 5%",
          rawDescription: "Promo",
        },
        {
          ...base,
          externalId: "d-3",
          bookingDate: day,
          amountCents: -10_000,
          currency: "USD",
          merchantName: "Store",
          rawDescription: "Online",
        },
        {
          ...base,
          externalId: "d-4",
          bookingDate: day,
          amountCents: -700,
          currency: "JPY",
          merchantName: "Kiosk",
          rawDescription: "Tokyo",
        },
      ]);
      // 1 EUR = 1.25 USD, so 100 USD = 80 EUR. No rate for JPY.
      await fixture.db
        .insert(investFxRates)
        .values({ base: "EUR", quote: "USD", day: "2026-11-10", rate: 1.25 });
    });

    it("converts each currency before adding, and names the ones it can't", async () => {
      const totals = await getTransactionTotals({ userId: USER_D });
      expect(totals.currency).toBe("EUR");
      expect(totals.outCents).toBe(1_000 + 500 + 8_000);
      expect(totals.unconverted).toEqual(["JPY"]);
    });

    it("treats % and _ in a search as literal characters", async () => {
      const percent = await getTransactionTotals({ userId: USER_D, query: "%" });
      expect(percent.outCents).toBe(500);
      const listed = await listTransactions({ userId: USER_D, query: "%" });
      expect(listed.rows.map((r) => r.merchantName)).toEqual(["Cashback 5%"]);
      const underscore = await listTransactions({ userId: USER_D, query: "_" });
      expect(underscore.rows).toEqual([]);
    });
  });
});
