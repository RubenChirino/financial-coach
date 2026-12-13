import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client, localDbPath: null }));
vi.mock("@/lib/env", () => ({
  env: () => ({
    AUTH_MODE: "local",
    INVEST_PRICE_REFRESH_MIN: 15,
    INVEST_REVIEW_HOURS: 6,
    INVEST_ANALYSIS_HOURS: 168,
  }),
}));

vi.mock("../review/run", () => ({
  runReview: async () => {},
  severeReviewPending: async () => true,
}));

const { eq } = await import("drizzle-orm");
const { investJobs, investListings, investSecurities, investTransactions, users } = await import(
  "@/db/schema"
);
const { schedulerBlock } = await import("./guards");
const { acquireLease, backoffMs, jobRows, LEASE_MS, MAX_BACKOFF_MS, releaseLease, requestRun } =
  await import("./lock");
const { dueByRow, jittered, plannedJobs, quoteWanted } = await import("./jobs");
type MarketDataProvider = import("../providers/market-data").MarketDataProvider;
const { isMissingTable, startInvestScheduler, stopInvestScheduler } = await import("./index");

const NOW = Date.UTC(2026, 5, 10, 10, 0);
const MIN = 60_000;

afterEach(async () => {
  await fixture.db.delete(investJobs);
});

describe("guards", () => {
  const server = { NEXT_RUNTIME: "nodejs", NODE_ENV: "production" };

  it("runs only in a long-lived Node.js server with the feature on", () => {
    expect(schedulerBlock(server, true)).toBeNull();
    expect(schedulerBlock({ ...server, NEXT_RUNTIME: "edge" }, true)).toBe("edge");
    expect(schedulerBlock({ ...server, NEXT_PHASE: "phase-production-build" }, true)).toBe("build");
    expect(schedulerBlock({ ...server, VERCEL: "1" }, true)).toBe("vercel");
    expect(schedulerBlock({ ...server, NODE_ENV: "test" }, true)).toBe("test");
    expect(schedulerBlock({ ...server, VITEST: "true" }, true)).toBe("test");
    expect(schedulerBlock(server, false)).toBe("disabled");
    expect(schedulerBlock({ ...server, INVEST_SCHEDULER: "off" }, true)).toBe("off");
  });

  it("never starts inside the test runner", async () => {
    await expect(startInvestScheduler()).resolves.toEqual({ started: false, reason: "test" });
    stopInvestScheduler();
  });

  it("recognises a database that predates the invest tables", () => {
    const err = new Error("query failed", {
      cause: new Error("SQLITE_ERROR: no such table: invest_jobs"),
    });
    expect(isMissingTable(err)).toBe(true);
    expect(isMissingTable(new Error("SQLITE_BUSY"))).toBe(false);
  });
});

describe("due rules", () => {
  const row = (nextRunAt: number | null) =>
    ({ nextRunAt: nextRunAt === null ? null : new Date(nextRunAt) }) as Parameters<
      typeof dueByRow
    >[0];

  it("runs a job that never ran, or whose time has come", () => {
    expect(dueByRow(null, NOW, 15 * MIN)).toBe(true);
    expect(dueByRow(row(null), NOW, 15 * MIN)).toBe(true);
    expect(dueByRow(row(NOW - 1), NOW, 15 * MIN)).toBe(true);
    expect(dueByRow(row(NOW + 5 * MIN), NOW, 15 * MIN)).toBe(false);
  });

  it("treats a next run beyond any interval or backoff as due (a shorter interval since)", () => {
    expect(dueByRow(row(NOW + 3 * MAX_BACKOFF_MS), NOW, 15 * MIN)).toBe(true);
  });

  it("spreads intervals by at most ±10%", () => {
    expect(jittered(1_000, () => 0)).toBe(900);
    expect(jittered(1_000, () => 0.5)).toBe(1_000);
    expect(jittered(1_000, () => 0.999_999)).toBe(1_100);
  });

  it("asks for quotes while the exchange is open and once after the close", () => {
    // Wednesday 10 June 2026. XETRA: 09:00–17:30 Berlin (07:00–15:30 UTC).
    expect(quoteWanted("XETRA", Date.UTC(2026, 5, 10, 10, 0))).toBe(true);
    expect(quoteWanted("XETRA", Date.UTC(2026, 5, 10, 15, 45))).toBe(true);
    expect(quoteWanted("XETRA", Date.UTC(2026, 5, 10, 18, 0))).toBe(false);
    // Saturday.
    expect(quoteWanted("XETRA", Date.UTC(2026, 5, 13, 10, 0))).toBe(false);
  });
});

describe("leases", () => {
  it("lets one owner hold a job until it releases it or the lease runs out", async () => {
    expect(await acquireLease("prices", "a", { now: NOW })).toBe(true);
    expect(await acquireLease("prices", "b", { now: NOW + MIN })).toBe(false);
    // The holder may renew.
    expect(await acquireLease("prices", "a", { now: NOW + MIN })).toBe(true);
    // A crashed holder's lease expires.
    expect(await acquireLease("prices", "b", { now: NOW + MIN + LEASE_MS + 1 })).toBe(true);
    // Only the holder can release.
    await releaseLease("prices", "a", { status: "ok", nextRunAt: NOW + 15 * MIN }, NOW + 2 * MIN);
    const [row] = await fixture.db.select().from(investJobs).where(eq(investJobs.key, "prices"));
    expect(row?.leaseOwner).toBe("b");
  });

  it("records outcomes and backs off exponentially after failures, up to six hours", async () => {
    expect(backoffMs(1)).toBe(MIN);
    expect(backoffMs(3)).toBe(4 * MIN);
    expect(backoffMs(30)).toBe(MAX_BACKOFF_MS);

    const fail = async (at: number) => {
      expect(await acquireLease("history", "a", { now: at })).toBe(true);
      await releaseLease("history", "a", { status: "error", error: new Error("boom") }, at);
      return (await jobRows(["history"])).get("history");
    };
    const first = await fail(NOW);
    expect(first).toMatchObject({
      failures: 1,
      lastStatus: "error",
      lastError: "boom",
      leaseOwner: null,
    });
    expect(first?.nextRunAt?.getTime()).toBe(NOW + MIN);
    const second = await fail(NOW + MIN);
    expect(second?.failures).toBe(2);
    expect(second?.nextRunAt?.getTime()).toBe(NOW + 3 * MIN);

    expect(await acquireLease("history", "a", { now: NOW + 3 * MIN })).toBe(true);
    await releaseLease(
      "history",
      "a",
      { status: "ok", nextRunAt: NOW + 6 * 3_600_000 },
      NOW + 3 * MIN,
    );
    const ok = (await jobRows(["history"])).get("history");
    expect(ok).toMatchObject({ failures: 0, lastStatus: "ok", lastError: null });
    expect(ok?.lastSuccessAt?.getTime()).toBe(NOW + 3 * MIN);
  });

  it("redacts API keys from stored errors", async () => {
    expect(await acquireLease("prices", "a", { now: NOW })).toBe(true);
    const err = new Error("GET https://eodhd.com/api/eod/X?api_token=fake-key failed");
    await releaseLease("prices", "a", { status: "error", error: err }, NOW);
    const row = (await jobRows(["prices"])).get("prices");
    expect(row?.lastError).not.toContain("fake-key");
  });

  it("makes a job due now on request, without touching a held lease", async () => {
    expect(await acquireLease("review:1", "a", { now: NOW, userId: null })).toBe(true);
    await requestRun("review:1", NOW + MIN);
    const row = (await jobRows(["review:1"])).get("review:1");
    expect(row?.nextRunAt?.getTime()).toBe(NOW + MIN);
    expect(row?.leaseOwner).toBe("a");
  });
});

describe("prices", () => {
  it("stores the quotes the day's budget covers and has their holders reviewed", async () => {
    await fixture.db.insert(users).values({ id: 1, encryptionSalt: "s" });
    const [sec] = await fixture.db
      .insert(investSecurities)
      .values({ name: "Fund", vehicle: "etf", metadataSource: "user" })
      .returning();
    const listings = await fixture.db
      .insert(investListings)
      .values(
        ["ONE.XETRA", "TWO.XETRA"].map((symbol) => ({
          symbol,
          securityId: sec!.id,
          exchange: "XETRA",
          quoteCurrency: "EUR",
          timezone: "Europe/Berlin",
          status: "active" as const,
        })),
      )
      .returning();
    await fixture.db.insert(investTransactions).values(
      listings.map((l) => ({
        userId: 1,
        type: "buy" as const,
        listingId: l.id,
        executedAt: new Date(NOW - 86_400_000),
        tz: "Europe/Madrid",
        unitsE8: 100_000_000,
        price: 10,
        priceCurrency: "EUR",
        fxToHome: 1,
        grossCents: 1000,
        currency: "EUR",
      })),
    );
    const asked: string[] = [];
    const provider: MarketDataProvider = {
      id: "fake",
      // 501 left with 500 in reserve: one of the two quotes.
      usage: async () => ({ used: 4499, dailyLimit: 5000, extra: 0, day: "2026-06-10" }),
      dailyBars: async () => [],
      intraday: async () => [],
      quotes: async (symbols) => {
        asked.push(...symbols);
        return new Map(
          symbols.map((s) => [s, { symbol: s, price: 10, at: NOW, previousClose: 10 }]),
        );
      },
      splits: async () => [],
      dividends: async () => [],
      search: async () => [],
    };
    const prices = (await plannedJobs(provider)).find((j) => j.key === "prices");
    const outcome = await prices?.run({ now: NOW, provider, requested: new Set() });
    expect(outcome).toMatchObject({ status: "skipped", reason: "budget" });
    expect(asked).toHaveLength(1);
    expect((await jobRows(["review:1"])).get("review:1")?.nextRunAt?.getTime()).toBe(NOW);
  });
});
