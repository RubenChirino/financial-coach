import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const schema = await import("@/db/schema");
const { loadDecisions, loadMemory } = await import("./memory");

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
    // Entered 95 days ago, and later corrected to a buy of four days ago.
    await fixture.db
      .update(schema.investJournal)
      .set({ createdAt: new Date(NOW - 95 * DAY) })
      .where(eq(schema.investJournal.transactionId, buy!.id));
    expect((await loadDecisions(me!.id, 90, NOW)).map((e) => [e.kind, e.at])).toContainEqual([
      "bought",
      NOW - 4 * DAY,
    ]);
    expect(events.map((e) => [e.kind, e.symbol, e.at])).toEqual([
      ["bought", "TWLD.XETRA", NOW - 4 * DAY],
      ["sold", "TWLD.XETRA", NOW - 10 * DAY],
    ]);
  });

  it("finds an old dismissal behind a busy journal", async () => {
    const [me] = await fixture.db.insert(schema.users).values({ encryptionSalt: "c" }).returning();
    await fixture.db.insert(schema.investJournal).values([
      {
        userId: me!.id,
        type: "rec_dismissed",
        payloadJson: "{}",
        createdAt: new Date(NOW - 30 * DAY),
      },
      {
        userId: me!.id,
        type: "rec_dismissed",
        payloadJson: "{}",
        createdAt: new Date(NOW - 95 * DAY),
      },
      ...Array.from({ length: 420 }, (_, i) => ({
        userId: me!.id,
        type: "review_hold" as const,
        payloadJson: "{}",
        createdAt: new Date(NOW - i * 60_000),
      })),
    ]);
    const kinds = (events: Awaited<ReturnType<typeof loadMemory>>) =>
      events.filter((e) => e.kind === "rec_dismissed").map((e) => e.at);
    expect(kinds(await loadMemory(me!.id, NOW))).toEqual([]);
    expect(kinds(await loadDecisions(me!.id, 90, NOW))).toEqual([NOW - 30 * DAY]);
  });
});
