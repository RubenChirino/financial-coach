import { and, eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createTestDb } from "../src/test/db-fixture";
import { seedInvestments } from "./seed-showcase-invest";

const { investListings, investPriceBars, investTransactions, users } = schema;
const { db } = await createTestDb();
await db.insert(users).values([
  { id: 1, encryptionSalt: "a" },
  { id: 2, encryptionSalt: "b" },
]);

const today = Date.parse("2026-06-10T00:00:00Z");
const seed = (userId: number) =>
  db.transaction((tx) => seedInvestments(tx, schema, { userId, today, rand: () => 0.5 }));

const goldBuys = (userId: number) =>
  db
    .select({
      listingId: investTransactions.listingId,
      executedAt: investTransactions.executedAt,
      price: investTransactions.price,
    })
    .from(investTransactions)
    .innerJoin(investListings, eq(investListings.id, investTransactions.listingId))
    .where(and(eq(investTransactions.userId, userId), eq(investListings.symbol, "XAUUSD.FOREX")));

describe("seedInvestments", () => {
  it("fills a second person over the shared prices, skipping a rejected one", async () => {
    await seed(1);
    const [first] = await goldBuys(1);
    if (!first?.listingId || !first.executedAt) throw new Error("no gold buy");
    const day = first.executedAt.toISOString().slice(0, 10);
    const bar = and(eq(investPriceBars.listingId, first.listingId), eq(investPriceBars.day, day));
    await db.update(investPriceBars).set({ close: 10_000, badBar: true }).where(bar);

    await seed(2);
    const buys = await goldBuys(2);
    expect(buys).toHaveLength(1);
    expect(buys[0]?.price).not.toBe(10_000);
    // The day before's price, on its own day.
    expect(buys[0]?.executedAt?.getTime()).toBeLessThan(first.executedAt.getTime());
    // The stored bar stays as it was, and no listing is there twice.
    const [kept] = await db.select().from(investPriceBars).where(bar);
    expect(kept).toMatchObject({ close: 10_000, badBar: true });
    const symbols = ["MNDO.XETRA", "NIMB.US", "XAUUSD.FOREX"];
    const listings = await db
      .select()
      .from(investListings)
      .where(inArray(investListings.symbol, symbols));
    expect(listings).toHaveLength(symbols.length);
  });
});
