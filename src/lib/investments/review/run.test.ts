import { and, eq, lt } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const testEnv: Record<string, unknown> = {
  AUTH_MODE: "local",
  LLM_PROVIDER: "ollama",
  OLLAMA_MODEL: "test-model",
  OLLAMA_BASE_URL: "http://127.0.0.1:11434",
  INVEST_LLM_NUM_CTX: 16_384,
  INVEST_NEWS_FEEDS: undefined,
};
vi.mock("@/lib/env", () => ({ env: () => testEnv }));
vi.mock("@/lib/investments/universe", () => ({ ensureUniverse: async () => {} }));

const schema = await import("@/db/schema");
const { runReview, severeReviewPending } = await import("./run");
const { loadReviewSnapshot } = await import("./signals");
type MarketDataProvider = import("../providers/market-data").MarketDataProvider;
type LlmHandle = import("@/lib/llm/gateway").LlmHandle;
type ProviderInfo = import("@/lib/llm/provider").ProviderInfo;
type ReviewAnswer = import("./schema").ReviewAnswer;

const NOW = Date.parse("2026-11-20T12:00:00Z");

/** Weekdays ending on `lastDay`. */
function weekdays(count: number, lastDay: string): string[] {
  const days: string[] = [];
  const d = new Date(`${lastDay}T00:00:00Z`);
  while (days.length < count) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) days.unshift(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return days;
}

const DAYS = weekdays(300, "2026-11-19");
/** A slow climb to about 110, then a 25% slide over the last month. */
const CLOSES = DAYS.map((_, i) => {
  const wiggle = 1 + 0.004 * Math.sin(i * 1.3);
  if (i < 280) return (100 + i * 0.035) * wiggle;
  const top = 100 + 279 * 0.035;
  return top * (1 - 0.25 * ((i - 279) / 20)) * wiggle;
});
const BUY_DAY = DAYS[200] as string;

const ids = { acmeSec: 0, acme: 0, worldSec: 0, world: 0, betaSec: 0, beta: 0 };

async function instrument(
  symbol: string,
  vehicle: "stock" | "etf",
  sleeve: "satellite" | "core_equity",
) {
  const [sec] = await fixture.db
    .insert(schema.investSecurities)
    .values({
      name: `${symbol} test`,
      vehicle,
      sleeve,
      metadataSource: "seed",
      exposureKey: symbol,
    })
    .returning();
  const [listing] = await fixture.db
    .insert(schema.investListings)
    .values({
      symbol,
      securityId: sec!.id,
      exchange: "AS",
      quoteCurrency: "EUR",
      timezone: "Europe/Amsterdam",
      status: "active",
    })
    .returning();
  await fixture.db
    .insert(schema.investPriceBars)
    .values(DAYS.map((day, i) => ({ listingId: listing!.id, day, close: CLOSES[i] as number })));
  return { sec: sec!.id, listing: listing!.id };
}

beforeAll(async () => {
  const acme = await instrument("ACME.AS", "stock", "satellite");
  const world = await instrument("WRLD.AS", "etf", "core_equity");
  // A second satellite, held only where a test asks for it.
  const beta = await instrument("BETA.AS", "stock", "satellite");
  Object.assign(ids, {
    acmeSec: acme.sec,
    acme: acme.listing,
    worldSec: world.sec,
    world: world.listing,
    betaSec: beta.sec,
    beta: beta.listing,
  });
});

let nextUser = 1;

/** Nine more falling satellites (made once): with ACME and BETA, two review batches. */
let moreSatellites: number[] | null = null;
async function nineMoreSatellites(): Promise<number[]> {
  if (!moreSatellites) {
    moreSatellites = [];
    for (let i = 1; i <= 9; i++) {
      moreSatellites.push((await instrument(`SAT${i}.AS`, "stock", "satellite")).listing);
    }
  }
  return moreSatellites;
}

/** A user who bought 10 units of each at the close of BUY_DAY (and of `extra`). */
async function holder(extra: number[] = []): Promise<number> {
  const id = nextUser++;
  await fixture.db.insert(schema.users).values({ id, encryptionSalt: `salt-${id}` });
  const price = CLOSES[200] as number;
  for (const listingId of [ids.acme, ids.world, ...extra]) {
    await fixture.db.insert(schema.investTransactions).values({
      userId: id,
      type: "buy",
      listingId,
      executedAt: new Date(`${BUY_DAY}T15:00:00Z`),
      tz: "Europe/Madrid",
      unitsE8: 10 * 100_000_000,
      price,
      priceCurrency: "EUR",
      fxToHome: 1,
      grossCents: Math.round(price * 1_000),
      currency: "EUR",
    });
  }
  return id;
}

function scripted(answer: (symbols: string[]) => ReviewAnswer) {
  let calls = 0;
  const resolveModel = async (): Promise<LlmHandle> => ({
    info: { provider: "ollama", model: "test-model", isLocal: true },
    generateText: async () => "",
    generateStructured: async <T>(call: { prompt: string }) => {
      calls += 1;
      const symbols = [...call.prompt.matchAll(/^- ([A-Z0-9.]+) \|/gm)].map((m) => m[1] as string);
      return answer(symbols) as T;
    },
    streamText: () => {
      throw new Error("not used");
    },
  });
  return { resolveModel, calls: () => calls };
}

const deps = (resolveModel?: () => Promise<LlmHandle>) => ({
  provider: null,
  resolveModel,
  modelDigest: async () => null,
});

async function alertsOf(userId: number) {
  return fixture.db
    .select()
    .from(schema.investAlerts)
    .where(eq(schema.investAlerts.userId, userId));
}

describe("review run", () => {
  it("raises a rules alert for a severe satellite fall without a model, once", async () => {
    const user = await holder();
    expect(await severeReviewPending(user, NOW)).toBe(true);

    const first = await runReview(
      { userId: user, trigger: "manual", useLlm: false, now: NOW },
      deps(),
    );
    expect(first).toMatchObject({ candidates: 1, reviewed: 0, llm: "llm_off" });
    const alerts = await alertsOf(user);
    const exit = alerts.find((a) => a.kind === "exit");
    expect(exit).toMatchObject({
      dedupeKey: `exit:${ids.acmeSec}`,
      origin: "rules",
      status: "open",
      securityId: ids.acmeSec,
    });
    expect(exit?.severity).not.toBe("info");
    const facts = JSON.parse(exit?.triggersJson ?? "[]") as { code: string }[];
    expect(facts.map((f) => f.code)).toEqual(expect.arrayContaining(["dd_entry", "dd_peak"]));
    expect(JSON.parse(exit?.baseRatesJson ?? "[]")).not.toEqual([]);

    // The core fund falls just as far but gets context, not a sell call (D5).
    const context = alerts.find((a) => a.securityId === ids.worldSec);
    expect(context).toMatchObject({ kind: "context", action: "hold", severity: "info" });
    expect(alerts.filter((a) => a.securityId === ids.worldSec && a.kind === "exit")).toEqual([]);

    // A rules alert covers the holding until the model can look.
    expect(await severeReviewPending(user, NOW + 60_000)).toBe(false);
    const again = await runReview(
      { userId: user, trigger: "schedule", useLlm: false, now: NOW + 60_000 },
      deps(),
    );
    expect(again.raised).toBe(0);
    expect((await alertsOf(user)).length).toBe(alerts.length);
    const journal = await fixture.db
      .select({ type: schema.investJournal.type })
      .from(schema.investJournal)
      .where(
        and(eq(schema.investJournal.userId, user), eq(schema.investJournal.type, "alert_raised")),
      );
    expect(journal.length).toBe(alerts.length);
  });

  it("stores the model's close call with its reasoning and the cited stats", async () => {
    const user = await holder();
    const model = scripted((symbols) => ({
      decisions: symbols.map((symbol) => ({
        symbol,
        action: "close",
        reason: "The fall broke the trend and the base rates are weak.",
        counterpoint: "A close back above the 200-day average.",
        stats: ["ret1y", "nope"],
        sources: [],
      })),
    }));
    const result = await runReview(
      { userId: user, trigger: "manual", now: NOW },
      deps(model.resolveModel),
    );
    expect(result).toMatchObject({ candidates: 1, reviewed: 1, llm: "used" });
    expect(model.calls()).toBe(1);
    const exit = (await alertsOf(user)).find((a) => a.kind === "exit");
    expect(exit).toMatchObject({
      origin: "ai",
      action: "close",
      rationale: "The fall broke the trend and the base rates are weak.",
      counterpoint: "A close back above the 200-day average.",
    });
    const stats = JSON.parse(exit?.statsJson ?? "[]") as { key: string }[];
    expect(stats.map((s) => s.key)).toEqual(["ret1y"]);
    const [row] = await fixture.db
      .select()
      .from(schema.investAnalyses)
      .where(and(eq(schema.investAnalyses.userId, user), eq(schema.investAnalyses.kind, "review")));
    expect(row).toMatchObject({ status: "ok", provider: "ollama", model: "test-model" });
  });

  it("journals a hold, raises no exit alert, and doesn't ask again while it stands", async () => {
    const user = await holder();
    const model = scripted((symbols) => ({
      decisions: symbols.map((symbol) => ({
        symbol,
        action: "hold",
        reason: "A satellite position within its cap; the plan allows the drawdown.",
        counterpoint: "A second leg down below the March low.",
        stats: [],
        sources: [],
      })),
    }));
    await runReview({ userId: user, trigger: "manual", now: NOW }, deps(model.resolveModel));
    expect((await alertsOf(user)).filter((a) => a.kind === "exit")).toEqual([]);
    const holds = await fixture.db
      .select()
      .from(schema.investJournal)
      .where(
        and(eq(schema.investJournal.userId, user), eq(schema.investJournal.type, "review_hold")),
      );
    expect(holds).toHaveLength(1);
    expect(holds[0]?.securityId).toBe(ids.acmeSec);

    const later = await runReview(
      { userId: user, trigger: "schedule", now: NOW + 6 * 3_600_000 },
      deps(model.resolveModel),
    );
    expect(later.llm).toBe("not_needed");
    expect(model.calls()).toBe(1);
    expect(await severeReviewPending(user, NOW + 6 * 3_600_000)).toBe(false);
  });

  it("checks the bands when the VIX spikes, once per event, without a new pick", async () => {
    const user = await holder();
    // A saved plan for every tier, so the user's tier has targets to drift from.
    const [analysis] = await fixture.db
      .insert(schema.investAnalyses)
      .values({
        userId: user,
        kind: "full",
        trigger: "manual",
        status: "ok",
        startedAt: new Date(NOW),
      })
      .returning();
    for (const tier of ["conservative", "moderate", "aggressive"] as const) {
      await fixture.db.insert(schema.investRecommendations).values([
        {
          userId: user,
          analysisId: analysis!.id,
          tier,
          listingId: ids.world,
          origin: "baseline",
          sleeve: "core_equity",
          weightBps: 6_000,
          targetCents: 0,
          currency: "EUR",
        },
        {
          userId: user,
          analysisId: analysis!.id,
          tier,
          listingId: ids.acme,
          origin: "baseline",
          sleeve: "satellite",
          weightBps: 500,
          targetCents: 0,
          currency: "EUR",
        },
      ]);
    }
    const [vixSec] = await fixture.db
      .insert(schema.investSecurities)
      .values({ name: "VIX", vehicle: "index", metadataSource: "seed", exposureKey: "index" })
      .returning();
    const [vix] = await fixture.db
      .insert(schema.investListings)
      .values({
        symbol: "VIX.INDX",
        securityId: vixSec!.id,
        exchange: "INDX",
        quoteCurrency: "USD",
        timezone: "America/New_York",
        investable: false,
        status: "active",
      })
      .returning();
    await fixture.db
      .insert(schema.investPriceBars)
      .values({ listingId: vix!.id, day: "2026-11-19", close: 36.5 });

    await runReview({ userId: user, trigger: "manual", useLlm: false, now: NOW }, deps());
    await runReview(
      { userId: user, trigger: "schedule", useLlm: false, now: NOW + 3_600_000 },
      deps(),
    );
    const market = (await alertsOf(user)).filter((a) => a.dedupeKey.startsWith("market:"));
    expect(market).toHaveLength(1);
    expect(market[0]).toMatchObject({
      kind: "rebalance",
      origin: "rules",
      status: "open",
      severity: "info",
    });
    const facts = JSON.parse(market[0]?.triggersJson ?? "[]") as { code: string }[];
    expect(facts.map((f) => f.code)).toEqual(
      expect.arrayContaining(["market_event", "drift", "new_money"]),
    );
    const events = await fixture.db
      .select()
      .from(schema.investJournal)
      .where(
        and(eq(schema.investJournal.userId, user), eq(schema.investJournal.type, "market_event")),
      );
    expect(events).toHaveLength(1);
    // The event never starts a new analysis: no new plan rows.
    const analyses = await fixture.db
      .select()
      .from(schema.investAnalyses)
      .where(and(eq(schema.investAnalyses.userId, user), eq(schema.investAnalyses.kind, "full")));
    expect(analyses).toHaveLength(1);

    // Every other user's review sees the spike too: drop it so later tests aren't affected.
    await fixture.db
      .delete(schema.investPriceBars)
      .where(eq(schema.investPriceBars.listingId, vix!.id));
  });

  it("asks again before a repair call to a cloud model, and stops once consent is gone", async () => {
    const { CloudConsentRequired } = await import("@/lib/llm/gateway");
    const cloud: ProviderInfo = { provider: "anthropic", model: "claude-test", isLocal: false };
    const run = async (allowed: () => Promise<ProviderInfo>) => {
      const user = await holder();
      let calls = 0;
      // First answer decides nothing, so the batch wants a repair call.
      const resolveModel = async (): Promise<LlmHandle> => ({
        info: cloud,
        generateText: async () => "",
        generateStructured: async <T>() => {
          calls += 1;
          return { decisions: [] } as T;
        },
        streamText: () => {
          throw new Error("not used");
        },
      });
      const result = await runReview(
        { userId: user, trigger: "manual", now: NOW },
        { ...deps(resolveModel), allowedModel: allowed },
      );
      return { result, calls };
    };

    // Still consented: the repair goes out.
    expect((await run(async () => cloud)).calls).toBe(2);

    // Revoked in Settings after the first call: no repair.
    const revoked = await run(async () => {
      throw new CloudConsentRequired();
    });
    expect(revoked.calls).toBe(1);
    expect(revoked.result.llm).toBe("cloudConsentRequired");

    // Another model chosen since: no repair to the old one either.
    const moved = await run(async () => ({ ...cloud, model: "claude-other" }));
    expect(moved.calls).toBe(1);
  });

  it("keeps what the first answer decided when consent stops the repair", async () => {
    const { CloudConsentRequired } = await import("@/lib/llm/gateway");
    const user = await holder([ids.beta]);
    let calls = 0;
    const resolveModel = async (): Promise<LlmHandle> => ({
      info: { provider: "anthropic", model: "claude-test", isLocal: false },
      generateText: async () => "",
      // Decides the first holding only, so the other wants a repair.
      generateStructured: async <T>(call: { prompt: string }) => {
        calls += 1;
        const [first] = [...call.prompt.matchAll(/^- ([A-Z0-9.]+) \|/gm)].map((m) => m[1]);
        return {
          decisions: [
            {
              symbol: first,
              action: "hold",
              reason: "A satellite within its cap; the plan allows the drawdown.",
              counterpoint: "A second leg down.",
              stats: [],
              sources: [],
            },
          ],
        } as T;
      },
      streamText: () => {
        throw new Error("not used");
      },
    });
    const result = await runReview(
      { userId: user, trigger: "manual", now: NOW },
      {
        ...deps(resolveModel),
        allowedModel: async () => {
          throw new CloudConsentRequired();
        },
      },
    );
    expect(calls).toBe(1);
    expect(result).toMatchObject({ candidates: 2, reviewed: 1, llm: "cloudConsentRequired" });
  });

  it("ends the run when consent stops a repair, without starting the next batch", async () => {
    const { CloudConsentRequired } = await import("@/lib/llm/gateway");
    const user = await holder([ids.beta, ...(await nineMoreSatellites())]);
    const sent: string[] = [];
    // Model A, then (after the person switched and allowed it) model B.
    const models = ["claude-a", "claude-b"];
    const resolveModel = async (): Promise<LlmHandle> => {
      const model = models.shift() ?? "claude-b";
      return {
        info: { provider: "anthropic", model, isLocal: false },
        generateText: async () => "",
        // Decides nothing, so every batch wants a repair.
        generateStructured: async <T>() => {
          sent.push(model);
          return { decisions: [] } as T;
        },
        streamText: () => {
          throw new Error("not used");
        },
      };
    };
    const result = await runReview(
      { userId: user, trigger: "manual", now: NOW },
      {
        ...deps(resolveModel),
        // By the repair, A is no longer the consented model.
        allowedModel: async () => {
          throw new CloudConsentRequired();
        },
      },
    );
    expect(result.candidates).toBe(11);
    expect(sent).toEqual(["claude-a"]);
    expect(result.llm).toBe("cloudConsentRequired");
  });

  it("reports the refusal that ended the run, over an earlier batch's error", async () => {
    const { CloudConsentRequired } = await import("@/lib/llm/gateway");
    const user = await holder([ids.beta, ...(await nineMoreSatellites())]);
    let sends = 0;
    const resolveModel = async (): Promise<LlmHandle> => ({
      info: { provider: "anthropic", model: "claude-test", isLocal: false },
      generateText: async () => "",
      // Decides nothing: the first batch ends invalid_answer after its repair.
      generateStructured: async <T>() => {
        sends += 1;
        return { decisions: [] } as T;
      },
      streamText: () => {
        throw new Error("not used");
      },
    });
    // Still allowed for the first batch's repair; revoked by the second's.
    let checks = 0;
    const allowedModel = async () => {
      checks += 1;
      if (checks > 1) throw new CloudConsentRequired();
      return { provider: "anthropic" as const, model: "claude-test", isLocal: false };
    };
    const result = await runReview(
      { userId: user, trigger: "manual", now: NOW },
      { ...deps(resolveModel), allowedModel },
    );
    expect(sends).toBe(3);
    expect(result.llm).toBe("cloudConsentRequired");
  });

  it("keeps the rules alert when the model is unreachable", async () => {
    const user = await holder();
    const down = async (): Promise<LlmHandle> => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
    };
    const result = await runReview({ userId: user, trigger: "manual", now: NOW }, deps(down));
    expect(result.llm).toBe("llm_unavailable");
    const exit = (await alertsOf(user)).find((a) => a.kind === "exit");
    expect(exit?.origin).toBe("rules");
  });

  it("measures the market by the plan's anchor, whatever order its funds are in", async () => {
    const user = await holder();
    const usa = await instrument("USAT.AS", "etf", "core_equity");
    const [analysis] = await fixture.db
      .insert(schema.investAnalyses)
      .values({
        userId: user,
        kind: "full",
        trigger: "manual",
        status: "ok",
        startedAt: new Date(NOW),
      })
      .returning();
    for (const tier of ["conservative", "moderate", "aggressive"] as const) {
      await fixture.db.insert(schema.investRecommendations).values(
        [
          { listingId: usa.listing, weightBps: 700 },
          { listingId: ids.world, weightBps: 4_800 },
        ].map((row) => ({
          ...row,
          userId: user,
          analysisId: analysis!.id,
          tier,
          origin: "llm" as const,
          sleeve: "core_equity" as const,
          targetCents: 0,
          currency: "EUR",
        })),
      );
    }
    const snap = await loadReviewSnapshot(user, { now: NOW, manual: true });
    expect(snap.market.benchSymbol).toBe("WRLD.AS");
  });

  it("judges corrected prices even when the budget stops the rest of the repair", async () => {
    const user = await holder();
    const lastDay = DAYS.at(-1) as string;
    const last = CLOSES.at(-1) as number;
    // A wrong close that looks like an unrecorded split; everything else is fresh.
    await fixture.db
      .update(schema.investPriceBars)
      .set({ close: last / 2 })
      .where(
        and(
          eq(schema.investPriceBars.listingId, ids.acme),
          eq(schema.investPriceBars.day, lastDay),
        ),
      );
    await fixture.db.update(schema.investListings).set({
      historyFetchedAt: new Date(NOW),
      actionsFetchedAt: new Date(NOW),
      quoteFetchedAt: new Date(NOW),
    });
    const before = await loadReviewSnapshot(user, { now: NOW, manual: false });
    const codes = (s: typeof before) =>
      s.held.find((h) => h.holding.listingId === ids.acme)?.evaluation.data.map((t) => t.code);
    expect(codes(before)).toContain("split_suspect");

    const asked: string[] = [];
    const provider: MarketDataProvider = {
      id: "fake",
      // Three calls left, two in reserve: the history, and no splits.
      usage: async () => ({ used: 17, dailyLimit: 20, extra: 0, day: "2026-11-20" }),
      dailyBars: async (symbol) => {
        asked.push(symbol);
        return [{ day: lastDay, open: null, high: null, low: null, close: last, volume: null }];
      },
      intraday: async () => [],
      quotes: async () => new Map(),
      splits: async () => {
        asked.push("splits");
        return [];
      },
      dividends: async () => [],
      search: async () => [],
    };
    await runReview(
      { userId: user, trigger: "manual", useLlm: false, now: NOW },
      { ...deps(), provider },
    );
    expect(asked).toEqual(["ACME.AS"]);
    const raised = (await alertsOf(user)).map((a) => a.dedupeKey);
    expect(raised).toContain(`exit:${ids.acmeSec}`);
    expect(raised).not.toContain(`split:${ids.acmeSec}`);
  });

  it("falls back to a held core fund when the plan's anchor has no month of history", async () => {
    const user = await holder();
    const fresh = await instrument("NEWF.AS", "etf", "core_equity");
    await fixture.db
      .delete(schema.investPriceBars)
      .where(
        and(
          eq(schema.investPriceBars.listingId, fresh.listing),
          lt(schema.investPriceBars.day, DAYS.at(-5) as string),
        ),
      );
    const [analysis] = await fixture.db
      .insert(schema.investAnalyses)
      .values({
        userId: user,
        kind: "full",
        trigger: "manual",
        status: "ok",
        startedAt: new Date(NOW),
      })
      .returning();
    await fixture.db.insert(schema.investRecommendations).values(
      (["conservative", "moderate", "aggressive"] as const).map((tier) => ({
        userId: user,
        analysisId: analysis!.id,
        tier,
        listingId: fresh.listing,
        origin: "baseline" as const,
        sleeve: "core_equity" as const,
        weightBps: 6_000,
        targetCents: 0,
        currency: "EUR",
      })),
    );
    const { market } = await loadReviewSnapshot(user, { now: NOW, manual: true });
    expect(market.benchSymbol).toBe("WRLD.AS");
    expect(market.benchM1).toBeLessThan(-0.1);
  });

  it("doesn't spend a small plan's calls on a VIX close it already has", async () => {
    const user = await holder();
    const fetched = { historyFetchedAt: new Date(NOW), quoteFetchedAt: new Date(NOW) };
    const [vix] = await fixture.db
      .select()
      .from(schema.investListings)
      .where(eq(schema.investListings.symbol, "VIX.INDX"));
    const bar = { listingId: vix!.id, day: "2026-11-19", close: 15 };
    await fixture.db.insert(schema.investPriceBars).values(bar);
    const asked = async (dailyLimit: number) => {
      const calls: string[] = [];
      const ask = (what: string) => async (symbol: string) => {
        calls.push(`${what}:${symbol}`);
        return [];
      };
      await fixture.db
        .update(schema.investListings)
        .set({ ...fetched, actionsFetchedAt: new Date(NOW) });
      // Both older than a routine refresh allows; the actions, not older than a month.
      const old = new Date(NOW - 10 * 86_400_000);
      await fixture.db
        .update(schema.investListings)
        .set({ historyFetchedAt: old, actionsFetchedAt: old })
        .where(eq(schema.investListings.id, vix!.id));
      const provider: MarketDataProvider = {
        id: "fake",
        usage: async () => ({ used: 0, dailyLimit, extra: 0, day: "2026-11-20" }),
        dailyBars: ask("bars"),
        intraday: async () => [],
        quotes: async () => new Map(),
        splits: ask("splits"),
        dividends: ask("dividends"),
        search: async () => [],
      };
      await runReview(
        { userId: user, trigger: "manual", useLlm: false, now: NOW },
        { ...deps(), provider },
      );
      return calls;
    };
    expect(await asked(20)).toEqual([]);
    expect(await asked(100_000)).toEqual([
      "bars:VIX.INDX",
      "splits:VIX.INDX",
      "dividends:VIX.INDX",
    ]);
    await fixture.db
      .delete(schema.investPriceBars)
      .where(eq(schema.investPriceBars.listingId, vix!.id));
  });

  it("takes an old VIX spike for unknown, not for today's market", async () => {
    const user = await holder();
    const [vix] = await fixture.db
      .select()
      .from(schema.investListings)
      .where(eq(schema.investListings.symbol, "VIX.INDX"));
    const ofVix = eq(schema.investPriceBars.listingId, vix!.id);
    const seen = async (days: Record<string, number>, quotedAt: string | null = null) => {
      await fixture.db.delete(schema.investPriceBars).where(ofVix);
      await fixture.db.insert(schema.investPriceBars).values(
        Object.entries(days).map(([day, close]) => ({
          listingId: vix!.id,
          day,
          close,
          badBar: close <= 0,
        })),
      );
      await fixture.db
        .update(schema.investListings)
        .set({ lastPrice: quotedAt ? 33 : null, lastPriceAt: quotedAt ? new Date(quotedAt) : null })
        .where(eq(schema.investListings.id, vix!.id));
      return (await loadReviewSnapshot(user, { now: NOW, manual: true })).market.vix;
    };
    // NOW is Friday the 20th: Thursday's close, or Wednesday's if Thursday was a holiday.
    expect(await seen({ "2026-11-18": 36, "2026-11-19": 0 })).toBe(36);
    expect(await seen({ "2026-11-17": 36, "2026-11-19": 0 })).toBeNull();
    expect(await seen({ "2026-11-17": 36 }, "2026-11-17T20:00:00Z")).toBeNull();
    expect(await seen({ "2026-11-17": 36 }, "2026-11-19T20:00:00Z")).toBe(33);
    await fixture.db.delete(schema.investPriceBars).where(ofVix);
    await fixture.db
      .update(schema.investListings)
      .set({ lastPrice: null, lastPriceAt: null })
      .where(eq(schema.investListings.id, vix!.id));
  });
});
