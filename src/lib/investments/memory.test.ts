import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const schema = await import("@/db/schema");
const { loadMemory } = await import("./memory");

const NOW = Date.parse("2026-11-29T12:00:00Z");
const DAY = 86_400_000;

describe("loadMemory", () => {
  it("dates trades when they happened, newest first, and skips other users", async () => {
    const [me, other] = await fixture.db
      .insert(schema.users)
      .values([{ encryptionSalt: "a" }, { encryptionSalt: "b" }])
      .returning();
    const [sec] = await fixture.db
      .insert(schema.investSecurities)
      .values({ name: "Test World Fund", vehicle: "etf", metadataSource: "user" })
      .returning();
    const [listing] = await fixture.db
      .insert(schema.investListings)
      .values({
        symbol: "TWLD.XETRA",
        securityId: sec!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      })
      .returning();
    const txn = (userId: number, type: "buy" | "sell", executedAt: number) => ({
      userId,
      type,
      listingId: listing!.id,
      executedAt: new Date(executedAt),
      tz: "Europe/Madrid",
      unitsE8: 100_000_000,
      price: 100,
      priceCurrency: "EUR",
      grossCents: 10_000,
      currency: "EUR",
    });
    const [sell, buy, foreign] = await fixture.db
      .insert(schema.investTransactions)
      .values([
        txn(me!.id, "sell", NOW - 10 * DAY),
        txn(me!.id, "buy", NOW - 4 * DAY),
        txn(other!.id, "buy", NOW - 1 * DAY),
      ])
      .returning();
    const journal = (userId: number, transactionId: number, type: string, at: number) => ({
      userId,
      type: "txn_recorded" as const,
      transactionId,
      securityId: sec!.id,
      payloadJson: JSON.stringify({ type, listingId: listing!.id, source: "manual" }),
      createdAt: new Date(at),
    });
    await fixture.db.insert(schema.investJournal).values([
      // The old sale typed in today, the buy typed in the day it happened.
      journal(me!.id, sell!.id, "sell", NOW - DAY / 2),
      journal(me!.id, buy!.id, "buy", NOW - 4 * DAY),
      journal(other!.id, foreign!.id, "buy", NOW - DAY),
    ]);

    const events = await loadMemory(me!.id, NOW);
    expect(events.map((e) => [e.kind, e.symbol, e.at])).toEqual([
      ["bought", "TWLD.XETRA", NOW - 4 * DAY],
      ["sold", "TWLD.XETRA", NOW - 10 * DAY],
    ]);
  });
});
