import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { eq } = await import("drizzle-orm");
const {
  investBrokers,
  investJournal,
  investListings,
  investSecurities,
  investTransactions,
  users,
} = await import("@/db/schema");
const ledger = await import("./ledger");
const { buildLots } = await import("./lots");
type TxnInput = import("./ledger").TxnInput;

const USER = 1;
const OTHER = 2;
const U = 100_000_000;
const NOW = Date.parse("2026-11-27T12:00:00Z");
let listingId = 0;
let brokerA = 0;
let brokerB = 0;

function trade(
  type: "buy" | "sell",
  day: string,
  units: number,
  grossCents: number,
  extra: Partial<TxnInput> = {},
): TxnInput {
  return {
    type,
    listingId,
    executedAt: new Date(`${day}T10:00:00Z`),
    tz: "Europe/Madrid",
    unitsE8: units * U,
    price: grossCents / 100 / units,
    priceCurrency: "EUR",
    priceSource: "user",
    fxToHome: 1,
    grossCents,
    feesCents: 0,
    withholdingCents: 0,
    currency: "EUR",
    brokerId: brokerA,
    ownership: "sole",
    source: "manual",
    ...extra,
  };
}

beforeAll(async () => {
  await fixture.db.insert(users).values([
    { id: USER, encryptionSalt: "a" },
    { id: OTHER, encryptionSalt: "b" },
  ]);
  const [sec] = await fixture.db
    .insert(investSecurities)
    .values({ name: "World ETF", vehicle: "etf", metadataSource: "seed" })
    .returning();
  const [l] = await fixture.db
    .insert(investListings)
    .values({
      symbol: "WRLD.XETRA",
      securityId: sec!.id,
      exchange: "XETRA",
      quoteCurrency: "EUR",
      timezone: "Europe/Berlin",
      status: "active",
    })
    .returning();
  listingId = l!.id;
  const brokers = await fixture.db
    .insert(investBrokers)
    .values([
      { userId: USER, name: "A" },
      { userId: USER, name: "B" },
    ])
    .returning();
  brokerA = brokers[0]!.id;
  brokerB = brokers[1]!.id;
});

async function lotsFor(userId: number) {
  return buildLots(ledger.toLedgerTxns(await ledger.loadLedger(userId)));
}

describe("ledger writes", () => {
  it("records buys and a sell, with journal entries that never carry the note", async () => {
    await ledger.recordTransaction(
      USER,
      trade("buy", "2026-01-10", 10, 100_000, { notes: "private note" }),
      NOW,
    );
    await ledger.recordTransaction(USER, trade("buy", "2026-02-10", 5, 60_000), NOW);
    await ledger.recordTransaction(USER, trade("sell", "2026-03-10", 12, 150_000), NOW);
    const { open, realized } = await lotsFor(USER);
    expect(open.reduce((n, l) => n + l.unitsE8, 0)).toBe(3 * U);
    expect(realized.reduce((n, r) => n + r.realizedCents, 0)).toBe(150_000 - 100_000 - 24_000);
    const journal = await fixture.db
      .select()
      .from(investJournal)
      .where(eq(investJournal.userId, USER));
    expect(journal).toHaveLength(3);
    expect(journal.some((j) => j.payloadJson.includes("private"))).toBe(false);
  });

  it("refuses a sell of more units than held at the time", async () => {
    await expect(
      ledger.recordTransaction(USER, trade("sell", "2026-03-11", 4, 40_000), NOW),
    ).rejects.toMatchObject({ code: "oversold" });
    // Held 10 on Jan 20: selling 11 then is refused even though more was bought later.
    await expect(
      ledger.recordTransaction(USER, trade("sell", "2026-01-20", 11, 110_000), NOW),
    ).rejects.toMatchObject({ code: "oversold" });
  });

  it("refuses future instants, foreign brokers and missing listings", async () => {
    await expect(
      ledger.recordTransaction(USER, trade("buy", "2026-12-25", 1, 1_000), NOW),
    ).rejects.toMatchObject({ code: "future" });
    const [foreign] = await fixture.db
      .insert(investBrokers)
      .values({ userId: OTHER, name: "X" })
      .returning();
    await expect(
      ledger.recordTransaction(
        USER,
        trade("buy", "2026-01-05", 1, 1_000, { brokerId: foreign!.id }),
        NOW,
      ),
    ).rejects.toMatchObject({ code: "broker_not_found" });
    await expect(
      ledger.recordTransaction(
        USER,
        trade("buy", "2026-01-05", 1, 1_000, { listingId: null }),
        NOW,
      ),
    ).rejects.toMatchObject({ code: "listing_required" });
  });

  it("re-matches the sell when an earlier buy is edited, and refuses an edit that oversells", async () => {
    const rows = (await ledger.loadLedger(USER)).rows;
    const firstBuy = rows[0]!;
    await ledger.updateTransaction(USER, firstBuy.id, trade("buy", "2026-01-10", 10, 90_000), NOW);
    const { realized } = await lotsFor(USER);
    expect(realized[0]).toMatchObject({ buyTxnId: firstBuy.id, costCents: 90_000 });
    await expect(
      ledger.updateTransaction(USER, firstBuy.id, trade("buy", "2026-01-10", 2, 18_000), NOW),
    ).rejects.toMatchObject({ code: "oversold" });
  });

  it("refuses deleting a buy a later sell depends on, and deletes the sell", async () => {
    const rows = (await ledger.loadLedger(USER)).rows;
    const buy = rows.find((r) => r.type === "buy")!;
    const sell = rows.find((r) => r.type === "sell")!;
    await expect(ledger.deleteTransaction(USER, buy.id)).rejects.toMatchObject({
      code: "oversold",
    });
    await expect(ledger.deleteTransaction(OTHER, sell.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await ledger.deleteTransaction(USER, sell.id);
    expect((await lotsFor(USER)).realized).toEqual([]);
  });

  it("records a transfer as a linked pair that moves lots between brokers", async () => {
    const { outId, inId } = await ledger.recordTransfer(
      USER,
      {
        listingId,
        unitsE8: 12 * U,
        fromBrokerId: brokerA,
        toBrokerId: brokerB,
        executedAt: new Date("2026-04-01T10:00:00Z"),
        tz: "Europe/Madrid",
        ownership: "sole",
        currency: "EUR",
      },
      NOW,
    );
    const pair = await fixture.db
      .select()
      .from(investTransactions)
      .where(eq(investTransactions.userId, USER));
    expect(pair.find((r) => r.id === outId)?.linkedTransactionId).toBe(inId);
    expect(pair.find((r) => r.id === inId)?.linkedTransactionId).toBe(outId);
    const { open, realized, problems } = await lotsFor(USER);
    expect(problems).toEqual([]);
    expect(realized).toEqual([]);
    expect(open.filter((l) => l.brokerId === brokerB).reduce((n, l) => n + l.unitsE8, 0)).toBe(
      12 * U,
    );

    await expect(
      ledger.recordTransfer(
        USER,
        {
          listingId,
          unitsE8: 50 * U,
          fromBrokerId: brokerA,
          toBrokerId: brokerB,
          executedAt: new Date("2026-04-02T10:00:00Z"),
          tz: "Europe/Madrid",
          ownership: "sole",
          currency: "EUR",
        },
        NOW,
      ),
    ).rejects.toMatchObject({ code: "oversold" });

    await ledger.deleteTransaction(USER, inId);
    const left = await fixture.db
      .select()
      .from(investTransactions)
      .where(eq(investTransactions.userId, USER));
    expect(left.some((r) => r.id === outId || r.id === inId)).toBe(false);
  });

  it("keeps users apart", async () => {
    expect((await ledger.loadLedger(OTHER)).rows).toEqual([]);
  });
});

describe("concurrent writes", () => {
  it("lets only one of two simultaneous sells of the same units through", async () => {
    const RACER = 3;
    await fixture.db.insert(users).values({ id: RACER, encryptionSalt: "r" });
    await ledger.recordTransaction(
      RACER,
      trade("buy", "2026-01-05", 1, 10_000, { brokerId: null }),
      NOW,
    );
    const sell = () =>
      ledger.recordTransaction(
        RACER,
        trade("sell", "2026-02-05", 1, 12_000, { brokerId: null }),
        NOW,
      );
    const results = await Promise.allSettled([sell(), sell()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = results.find((r) => r.status === "rejected");
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({ code: "oversold" });
    expect((await lotsFor(RACER)).problems).toEqual([]);
  });
});
