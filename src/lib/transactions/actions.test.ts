import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const session = vi.hoisted(() => ({ current: { userId: 1 } as { userId: number } | null }));
vi.mock("@/lib/auth/session", () => ({ getCurrentSession: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { accounts, institutions, requisitions, transactions, users } = await import("@/db/schema");
const { loadMoreTransactionsAction, searchTransactionsAction } = await import("./actions");

beforeAll(async () => {
  const { db } = fixture;
  for (const id of [1, 2]) {
    await db.insert(users).values({ id, encryptionSalt: `s${id}` });
    const [inst] = await db
      .insert(institutions)
      .values({ providerInstitutionId: `I${id}`, name: "Bank", country: "ES" })
      .returning({ id: institutions.id });
    const [req] = await db
      .insert(requisitions)
      .values({
        userId: id,
        institutionId: inst!.id,
        providerRequisitionId: "ENC",
        status: "linked",
        reference: `r${id}`,
      })
      .returning({ id: requisitions.id });
    const [acc] = await db
      .insert(accounts)
      .values({ userId: id, requisitionId: req!.id, providerAccountId: "ENC", name: "Main" })
      .returning({ id: accounts.id });
    // 60 payments a day on two days, every other one to the same shop.
    await db.insert(transactions).values(
      Array.from({ length: 120 }, (_, i) => ({
        userId: id,
        accountId: acc!.id,
        externalId: `t${id}-${i}`,
        bookingDate: new Date(Date.UTC(2026, 2, 1 + (i % 2))),
        amountCents: -100,
        currency: "EUR",
        merchantName: i % 4 < 2 ? "Cafe Luna" : "Market",
        rawDescription: "x",
      })),
    );
  }
});

describe("searching and loading more", () => {
  it("finds a term over the whole history, with its totals and next page", async () => {
    const found = await searchTransactionsAction({ query: "luna" });
    expect(found?.rows).toHaveLength(50);
    expect(found?.totals).toMatchObject({ count: 60, outCents: 6_000 });
    const rest = await loadMoreTransactionsAction(found!.nextCursor!, { query: "luna" });
    expect(rest.rows).toHaveLength(10);
    expect(rest.nextCursor).toBeNull();
    expect(new Set([...found!.rows, ...rest.rows].map((r) => r.id)).size).toBe(60);
  });

  it("keeps the picked days on every page", async () => {
    // The later day: without the filter, page two would go on into March 1.
    const filters = { dates: ["2026-03-02"] };
    const found = await searchTransactionsAction(filters);
    const rest = await loadMoreTransactionsAction(found!.nextCursor!, filters);
    const days = [...found!.rows, ...rest.rows].map((r) =>
      r.bookingDate.toISOString().slice(0, 10),
    );
    expect(days).toHaveLength(60);
    expect(new Set(days)).toEqual(new Set(filters.dates));
  });

  it("refuses bad filters and a missing session", async () => {
    expect(await searchTransactionsAction({ query: "x".repeat(201) })).toBeNull();
    expect(await searchTransactionsAction({ dates: ["2026-02-30"] })).toBeNull();
    session.current = null;
    expect(await searchTransactionsAction({ query: "luna" })).toBeNull();
    session.current = { userId: 1 };
  });
});
