import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const testEnv: Record<string, string | undefined> = {
  AUTH_MODE: "local",
  INVEST_ENABLED: undefined,
  EODHD_API_KEY: undefined,
};
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

let session: { userId: number; isGuest?: boolean } | null = null;
vi.mock("@/lib/auth/session", () => ({ getCurrentSession: async () => session }));

const { eq } = await import("drizzle-orm");
const {
  investAlerts,
  investAnalyses,
  investBrokers,
  investJournal,
  investListings,
  investRecommendations,
  investSecurities,
  investSettings,
  investTransactions,
  users,
} = await import("@/db/schema");
const actions = await import("./actions");
const alertActions = await import("./alert-actions");
const recommendActions = await import("./recommend-actions");

const USER = 1;
const OTHER = 2;
const GUEST = 3;
let listingId = 0;

const buy = (over: Partial<import("./actions").TradeActionInput> = {}) => ({
  side: "buy" as const,
  listingId,
  instantMs: Date.parse("2026-03-02T10:00:00Z"),
  tz: "Europe/Madrid",
  units: 2,
  price: 50,
  feesCents: 100,
  ...over,
});

beforeAll(async () => {
  await fixture.db.insert(users).values([
    { id: USER, encryptionSalt: "a" },
    { id: OTHER, encryptionSalt: "b" },
    { id: GUEST, encryptionSalt: "c", isGuest: true },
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
});

beforeEach(() => {
  session = { userId: USER };
  testEnv.AUTH_MODE = "local";
  testEnv.INVEST_ENABLED = undefined;
});

describe("investments actions", () => {
  it("records a buy with a typed price and previews the same numbers", async () => {
    const preview = await actions.previewTradeAction(buy());
    expect(preview).toMatchObject({
      ok: true,
      data: { grossCents: 10_000, unitsE8: 200_000_000, priceSource: "user", fx: 1 },
    });
    const res = await actions.recordTradeAction(buy({ notes: "my note" }));
    expect(res.ok).toBe(true);
    const rows = await fixture.db
      .select()
      .from(investTransactions)
      .where(eq(investTransactions.userId, USER));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      grossCents: 10_000,
      feesCents: 100,
      currency: "EUR",
      notes: "my note",
    });
  });

  it("refuses guests, signed-out users and the hosted default", async () => {
    session = { userId: GUEST, isGuest: true };
    expect(await actions.recordTradeAction(buy())).toEqual({ ok: false, error: "guestReadOnly" });
    session = null;
    expect(await actions.recordTradeAction(buy())).toEqual({ ok: false, error: "unauthenticated" });
    session = { userId: USER };
    testEnv.AUTH_MODE = "oauth";
    expect(await actions.recordTradeAction(buy())).toEqual({ ok: false, error: "disabled" });
    testEnv.INVEST_ENABLED = "on";
    expect((await actions.previewTradeAction(buy())).ok).toBe(true);
  });

  it("refuses a future instant, an oversold sell and bad input", async () => {
    const future = await actions.recordTradeAction(buy({ instantMs: Date.now() + 86_400_000 }));
    expect(future).toEqual({ ok: false, error: "future" });
    const oversold = await actions.recordTradeAction(
      buy({ side: "sell", units: 5, instantMs: Date.parse("2026-03-03T10:00:00Z") }),
    );
    expect(oversold).toEqual({ ok: false, error: "oversold" });
    expect(await actions.recordTradeAction(buy({ tz: "Mars/Olympus" }))).toEqual({
      ok: false,
      error: "invalid_input",
    });
    expect(
      await actions.recordTradeAction(buy({ units: undefined, amountCents: undefined })),
    ).toEqual({ ok: false, error: "invalid_input" });
  });

  it("keeps each user's ledger and brokers private", async () => {
    session = { userId: OTHER };
    const [row] = await fixture.db
      .select()
      .from(investTransactions)
      .where(eq(investTransactions.userId, USER));
    expect(await actions.deleteTransactionAction(row!.id)).toEqual({
      ok: false,
      error: "not_found",
    });
    const broker = await actions.saveBrokerAction({ name: "Mine" });
    expect(broker.ok).toBe(true);
    session = { userId: USER };
    if (!broker.ok) return;
    expect(await actions.saveBrokerAction({ id: broker.data.id, name: "Stolen" })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect((await actions.recordTradeAction(buy({ brokerId: broker.data.id }))).ok).toBe(false);
  });

  it("stores the disclaimer acknowledgement", async () => {
    expect((await actions.acknowledgeDisclaimerAction()).ok).toBe(true);
    const [s] = await fixture.db
      .select()
      .from(investSettings)
      .where(eq(investSettings.userId, USER));
    expect(s?.disclaimerAckAt).toBeInstanceOf(Date);
  });

  it("records a typed price for manual mode, never in the future", async () => {
    expect(
      (await actions.addManualPriceAction({ listingId, day: "2026-03-02", close: 51 })).ok,
    ).toBe(true);
    expect(await actions.addManualPriceAction({ listingId, day: "2999-01-01", close: 51 })).toEqual(
      { ok: false, error: "future" },
    );
  });

  it("accepts today's price east of Greenwich, where the day starts before UTC's", async () => {
    const utcDay = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const add = (day: string) => actions.addManualPriceAction({ listingId, day, close: 52 });
    expect((await add(utcDay(1))).ok).toBe(true);
    expect(await add(utcDay(2))).toEqual({ ok: false, error: "future" });
  });
  it("links a buy to the user's own recommendation for that security, and only that", async () => {
    const [goldSec] = await fixture.db
      .insert(investSecurities)
      .values({ name: "Gold ETC", vehicle: "etc", metadataSource: "seed" })
      .returning();
    const [gold] = await fixture.db
      .insert(investListings)
      .values({
        symbol: "GOLD.XETRA",
        securityId: goldSec!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      })
      .returning();
    const recommend = async (userId: number, recListing: number) => {
      const [analysis] = await fixture.db
        .insert(investAnalyses)
        .values({ userId, kind: "full", trigger: "manual", status: "skipped" })
        .returning();
      const [rec] = await fixture.db
        .insert(investRecommendations)
        .values({
          userId,
          analysisId: analysis!.id,
          tier: "moderate",
          listingId: recListing,
          origin: "baseline",
          sleeve: "core_equity",
          weightBps: 6_000,
          targetCents: 0,
          currency: "EUR",
        })
        .returning();
      return rec!.id;
    };
    const mine = await recommend(USER, listingId);
    const theirs = await recommend(OTHER, listingId);
    const forGold = await recommend(USER, gold!.id);
    const ledgerSize = async () =>
      (
        await fixture.db
          .select()
          .from(investTransactions)
          .where(eq(investTransactions.userId, USER))
      ).length;
    const before = await ledgerSize();

    expect(await actions.recordTradeAction(buy({ recommendationId: theirs }))).toEqual({
      ok: false,
      error: "recommendation_not_found",
    });
    expect(await actions.recordTradeAction(buy({ recommendationId: forGold }))).toEqual({
      ok: false,
      error: "recommendation_not_found",
    });
    expect(await ledgerSize()).toBe(before);

    const res = await actions.recordTradeAction(buy({ recommendationId: mine }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [txn] = await fixture.db
      .select()
      .from(investTransactions)
      .where(eq(investTransactions.id, res.data.id));
    expect(txn).toMatchObject({ source: "recommendation", recommendationId: mine });
    const [rec] = await fixture.db
      .select({ status: investRecommendations.status })
      .from(investRecommendations)
      .where(eq(investRecommendations.id, mine));
    expect(rec!.status).toBe("accepted");
    const entries = await fixture.db
      .select({ type: investJournal.type, userId: investJournal.userId })
      .from(investJournal)
      .where(eq(investJournal.recommendationId, mine));
    // The trade's own entry carries the link too.
    expect(entries).toEqual([
      { type: "txn_recorded", userId: USER },
      { type: "rec_accepted", userId: USER },
    ]);
  });
});

describe("alert actions", () => {
  async function openAlert(userId: number, dedupeKey: string) {
    const [listing] = await fixture.db
      .select({ securityId: investListings.securityId })
      .from(investListings)
      .where(eq(investListings.id, listingId));
    const [row] = await fixture.db
      .insert(investAlerts)
      .values({
        userId,
        securityId: listing!.securityId,
        origin: "rules",
        kind: "exit",
        action: "consider_close",
        severity: "warning",
        dedupeKey,
      })
      .returning();
    return row!;
  }

  it("links a sell to its alert, marks it acted on and frees its key", async () => {
    const alert = await openAlert(USER, "exit:sell");
    const sell = await actions.recordTradeAction(
      buy({
        side: "sell",
        units: 0.5,
        instantMs: Date.parse("2026-03-10T10:00:00Z"),
        alertId: alert.id,
      }),
    );
    expect(sell.ok).toBe(true);
    if (!sell.ok) return;
    const [txn] = await fixture.db
      .select()
      .from(investTransactions)
      .where(eq(investTransactions.id, sell.data.id));
    expect(txn).toMatchObject({ alertId: alert.id, closeReason: "alert" });
    const [after] = await fixture.db
      .select()
      .from(investAlerts)
      .where(eq(investAlerts.id, alert.id));
    expect(after).toMatchObject({ status: "acted", dedupeKey: `exit:sell#${alert.id}` });
    const acted = await fixture.db
      .select()
      .from(investJournal)
      .where(eq(investJournal.alertId, alert.id));
    expect(acted.map((j) => j.type).sort()).toEqual(["alert_acted", "txn_recorded"]);
  });

  it("refuses another user's alert, on trades and on dismissals", async () => {
    const theirs = await openAlert(OTHER, "exit:theirs");
    expect(await actions.recordTradeAction(buy({ alertId: theirs.id }))).toEqual({
      ok: false,
      error: "alert_not_found",
    });
    expect(await alertActions.dismissAlertAction(theirs.id)).toEqual({
      ok: false,
      error: "alert_not_found",
    });
    const [still] = await fixture.db
      .select()
      .from(investAlerts)
      .where(eq(investAlerts.id, theirs.id));
    expect(still?.status).toBe("open");
  });

  it("dismisses an open alert once, and refuses guests", async () => {
    const alert = await openAlert(USER, "exit:dismiss");
    session = { userId: GUEST, isGuest: true };
    expect(await alertActions.dismissAlertAction(alert.id)).toEqual({
      ok: false,
      error: "guestReadOnly",
    });
    session = { userId: USER };
    expect(await alertActions.dismissAlertAction(alert.id)).toEqual({ ok: true, data: undefined });
    expect(await alertActions.dismissAlertAction(alert.id)).toEqual({
      ok: false,
      error: "alert_not_open",
    });
    const [row] = await fixture.db.select().from(investAlerts).where(eq(investAlerts.id, alert.id));
    // Dismissed keeps its key: the same condition doesn't alert again unless it worsens.
    expect(row).toMatchObject({ status: "dismissed", dedupeKey: "exit:dismiss" });
  });
});

describe("advisor settings action", () => {
  const base = {
    jurisdiction: "ES" as const,
    autoAnalysis: false,
    autoReview: true,
    inflationBps: 250,
  };
  const stored = async () => {
    const [row] = await fixture.db
      .select({ cmaJson: investSettings.cmaJson })
      .from(investSettings)
      .where(eq(investSettings.userId, USER));
    return row?.cmaJson ? (JSON.parse(row.cmaJson) as { sleeves: unknown }).sleeves : null;
  };

  it("stores only the sleeves it knows, and only the values given", async () => {
    session = { userId: USER };
    const res = await recommendActions.saveAdvisorSettingsAction({
      ...base,
      cma: {
        core_equity: { returnBps: 550, volBps: null },
        cash: { returnBps: null, volBps: null },
      },
    });
    expect(res.ok).toBe(true);
    expect(await stored()).toEqual({ core_equity: { returnBps: 550 } });
  });

  it("refuses unexpected keys in the request and never writes to a prototype", async () => {
    session = { userId: USER };
    const cma = JSON.parse(
      '{"__proto__":{"returnBps":1},"constructor":{"returnBps":1},"evil":{"returnBps":1}}',
    );
    const res = await recommendActions.saveAdvisorSettingsAction({ ...base, cma });
    expect(res.ok).toBe(false);
    expect(await stored()).toEqual({ core_equity: { returnBps: 550 } });
    expect(({} as Record<string, unknown>).returnBps).toBeUndefined();
  });
});

describe("broker catalog and assignment actions", () => {
  const ME = 4;
  const SOMEONE = 5;

  beforeAll(async () => {
    await fixture.db.insert(users).values([
      { id: ME, encryptionSalt: "d" },
      { id: SOMEONE, encryptionSalt: "e" },
    ]);
  });

  const mine = () => fixture.db.select().from(investBrokers).where(eq(investBrokers.userId, ME));

  it("adds a popular broker with its order rules, once", async () => {
    session = { userId: ME };
    const first = await actions.addCatalogBrokerAction("trade-republic");
    expect(first.ok).toBe(true);
    const again = await actions.addCatalogBrokerAction("trade-republic");
    expect(again).toEqual(first);
    expect(await mine()).toMatchObject([
      { name: "Trade Republic", fractional: true, minOrderCents: 100, currency: "EUR" },
    ]);
    expect(await actions.addCatalogBrokerAction("nope")).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("reuses a broker added under another name, and brings back an archived one", async () => {
    session = { userId: ME };
    const ibkr = await actions.saveBrokerAction({ name: "IBKR" });
    if (!ibkr.ok) throw new Error("save failed");
    expect(await actions.addCatalogBrokerAction("interactive-brokers")).toEqual(ibkr);
    await actions.archiveBrokerAction(ibkr.data.id);
    // Without transactions archiving deletes it, so archive one by hand.
    const [degiro] = await fixture.db
      .insert(investBrokers)
      .values({ userId: ME, name: "Degiro", archivedAt: new Date() })
      .returning();
    expect(await actions.addCatalogBrokerAction("degiro")).toEqual({
      ok: true,
      data: { id: degiro!.id },
    });
    const [row] = await fixture.db
      .select()
      .from(investBrokers)
      .where(eq(investBrokers.id, degiro!.id));
    expect(row!.archivedAt).toBeNull();
  });

  it("sets a broker on past rows recorded without one", async () => {
    session = { userId: ME };
    const tradeRes = await actions.recordTradeAction(buy());
    const feeRes = await actions.recordFeeAction({
      atMs: Date.parse("2026-03-05T10:00:00Z"),
      tz: "Europe/Madrid",
      amountCents: 300,
    });
    if (!tradeRes.ok || !feeRes.ok) throw new Error("record failed");
    const broker = await actions.addCatalogBrokerAction("trade-republic");
    if (!broker.ok) throw new Error("add failed");

    const res = await actions.assignBrokerAction({
      ids: [tradeRes.data.id, feeRes.data.id],
      brokerId: broker.data.id,
    });
    expect(res).toEqual({ ok: true, data: { updated: 2 } });
    const rows = await fixture.db
      .select({ brokerId: investTransactions.brokerId })
      .from(investTransactions)
      .where(eq(investTransactions.userId, ME));
    expect(rows.every((r) => r.brokerId === broker.data.id)).toBe(true);
    const edits = await fixture.db
      .select()
      .from(investJournal)
      .where(eq(investJournal.transactionId, tradeRes.data.id));
    expect(edits.map((e) => e.type)).toEqual(["txn_recorded", "txn_edited"]);
  });

  it("never touches someone else's rows or brokers, and refuses guests", async () => {
    session = { userId: SOMEONE };
    const theirs = await actions.recordTradeAction(buy());
    const theirBroker = await actions.saveBrokerAction({ name: "Theirs" });
    if (!theirs.ok || !theirBroker.ok) throw new Error("setup failed");

    session = { userId: ME };
    const [myBroker] = await mine();
    expect(
      await actions.assignBrokerAction({ ids: [theirs.data.id], brokerId: myBroker!.id }),
    ).toEqual({ ok: true, data: { updated: 0 } });
    const [mineRow] = await fixture.db
      .select()
      .from(investTransactions)
      .where(eq(investTransactions.userId, ME));
    expect(
      await actions.assignBrokerAction({ ids: [mineRow!.id], brokerId: theirBroker.data.id }),
    ).toEqual({ ok: false, error: "broker_not_found" });

    session = { userId: GUEST, isGuest: true };
    expect(await actions.assignBrokerAction({ ids: [1], brokerId: 1 })).toEqual({
      ok: false,
      error: "guestReadOnly",
    });
  });

  it("refuses a change that would leave a later transfer without its units", async () => {
    session = { userId: SOMEONE };
    const a = await actions.saveBrokerAction({ name: "A" });
    const b = await actions.saveBrokerAction({ name: "B" });
    if (!a.ok || !b.ok) throw new Error("setup failed");
    const bought = await actions.recordTradeAction(
      buy({ brokerId: a.data.id, instantMs: Date.parse("2026-03-10T10:00:00Z") }),
    );
    if (!bought.ok) throw new Error("buy failed");
    const moved = await actions.recordTransferAction({
      listingId,
      units: 2,
      fromBrokerId: a.data.id,
      toBrokerId: b.data.id,
      atMs: Date.parse("2026-03-11T10:00:00Z"),
      tz: "Europe/Madrid",
    });
    expect(moved.ok).toBe(true);
    expect(
      await actions.assignBrokerAction({ ids: [bought.data.id], brokerId: b.data.id }),
    ).toEqual({ ok: false, error: "oversold" });
  });
});
