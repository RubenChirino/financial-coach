import { and, asc, eq } from "drizzle-orm";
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
// The test inserts its own small universe instead of the seeds.
vi.mock("@/lib/investments/universe", () => ({ ensureUniverse: async () => {} }));

const schema = await import("@/db/schema");
const { CloudConsentRequired } = await import("@/lib/llm/gateway");
const { runAnalysis, startAnalysisRow, regimeLines, shortlist, STALE_RUN_MS } = await import(
  "./run"
);
const { getRecommendations } = await import("../recommendations");
const decisions = await import("./decisions");
type LlmHandle = import("@/lib/llm/gateway").LlmHandle;
type MarketDataProvider = import("../providers/market-data").MarketDataProvider;
type AnalysisAnswer = import("./schema").AnalysisAnswer;
type Tier = import("../types").Tier;

const NOW = Date.parse("2026-11-20T12:00:00Z");
const NEWS_DAY = Date.parse("2026-11-18T10:00:00Z");

// ---------------------------------------------------------------------------
// A small universe with a year and a bit of daily bars
// ---------------------------------------------------------------------------

interface Instrument {
  symbol: string;
  exchange: string;
  vehicle: "etf" | "etc" | "stock";
  sleeve: "core_equity" | "fixed_income" | "real_assets" | "satellite";
  exposureKey: string;
  terBps?: number;
  hedgedTo?: string;
  newsQuery?: string;
  base: number;
  drift: number;
}

const INSTRUMENTS: Instrument[] = [
  {
    symbol: "WRLD.XETRA",
    exchange: "XETRA",
    vehicle: "etf",
    sleeve: "core_equity",
    exposureKey: "eq_global",
    terBps: 20,
    base: 100,
    drift: 0.0004,
  },
  {
    symbol: "WRL2.XETRA",
    exchange: "XETRA",
    vehicle: "etf",
    sleeve: "core_equity",
    exposureKey: "eq_global",
    terBps: 22,
    base: 50,
    drift: 0.0004,
  },
  {
    symbol: "BOND.XETRA",
    exchange: "XETRA",
    vehicle: "etf",
    sleeve: "fixed_income",
    exposureKey: "bond_global_agg_eur_h",
    terBps: 10,
    hedgedTo: "EUR",
    base: 5,
    drift: 0.0001,
  },
  {
    symbol: "GOLD.XETRA",
    exchange: "XETRA",
    vehicle: "etc",
    sleeve: "real_assets",
    exposureKey: "gold",
    terBps: 12,
    base: 70,
    drift: 0.0006,
  },
  {
    symbol: "TECH.XETRA",
    exchange: "XETRA",
    vehicle: "etf",
    sleeve: "satellite",
    exposureKey: "eq_us_tech",
    terBps: 35,
    base: 40,
    drift: 0.0009,
  },
  {
    symbol: "ASML.AS",
    exchange: "AS",
    vehicle: "stock",
    sleeve: "satellite",
    exposureKey: "single_stock",
    newsQuery: "ASML",
    base: 600,
    drift: 0.0012,
  },
];

const listingIds = new Map<string, number>();
const securityIds = new Map<string, number>();

/** 300 weekdays ending on the day before NOW. */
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

async function seedUniverse() {
  const days = weekdays(300, "2026-11-19");
  for (const [k, inst] of INSTRUMENTS.entries()) {
    const [sec] = await fixture.db
      .insert(schema.investSecurities)
      .values({
        name: `${inst.symbol} test`,
        vehicle: inst.vehicle,
        domicile: inst.vehicle === "stock" ? "NL" : "IE",
        isUcits: inst.vehicle === "etf" ? true : null,
        distribution: inst.vehicle === "stock" ? null : "acc",
        terBps: inst.terBps ?? null,
        hedgedTo: inst.hedgedTo ?? null,
        exposureKey: inst.exposureKey,
        sleeve: inst.sleeve,
        metadataSource: "seed",
      })
      .returning();
    const [listing] = await fixture.db
      .insert(schema.investListings)
      .values({
        symbol: inst.symbol,
        securityId: sec!.id,
        exchange: inst.exchange,
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        newsQuery: inst.newsQuery ?? null,
        status: "active",
      })
      .returning();
    listingIds.set(inst.symbol, listing!.id);
    securityIds.set(inst.symbol, sec!.id);
    await fixture.db.insert(schema.investPriceBars).values(
      days.map((day, i) => ({
        listingId: listing!.id,
        day,
        close: inst.base * (1 + inst.drift) ** i * (1 + 0.01 * Math.sin(i / 4 + k)),
      })),
    );
  }
}

let nextUser = 1;

/** A user, optionally holding 10 units of the world fund. */
async function newUser(opts: { holds?: boolean } = {}): Promise<number> {
  const id = nextUser++;
  await fixture.db.insert(schema.users).values({ id, encryptionSalt: `salt-${id}` });
  if (opts.holds) {
    await fixture.db.insert(schema.investTransactions).values({
      userId: id,
      type: "buy",
      listingId: listingIds.get("WRLD.XETRA")!,
      executedAt: new Date("2026-06-01T10:00:00Z"),
      tz: "Europe/Madrid",
      unitsE8: 10 * 100_000_000,
      price: 100,
      priceCurrency: "EUR",
      fxToHome: 1,
      grossCents: 100_000,
      currency: "EUR",
    });
  }
  return id;
}

/** The middle of the month `offset` months from now: sizing reads the real clock. */
function midMonth(offset: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 15, 12));
}

/**
 * A holder with everything the app knows about them that a prompt must never
 * carry: account and institution names, merchants, a goal, a profile note and a
 * ledger note, each marked PRIVATE-.
 */
async function userWithPrivateData(): Promise<number> {
  const id = await newUser({ holds: true });
  const d = fixture.db;
  const [inst] = await d
    .insert(schema.institutions)
    .values({ providerInstitutionId: `PRIV-${id}`, name: "PRIVATE-BANK", country: "ES" })
    .returning();
  const [req] = await d
    .insert(schema.requisitions)
    .values({
      userId: id,
      institutionId: inst!.id,
      provider: "demo",
      providerRequisitionId: `priv-${id}`,
      status: "linked",
      reference: `priv-${id}`,
    })
    .returning();
  const [account] = await d
    .insert(schema.accounts)
    .values({
      userId: id,
      requisitionId: req!.id,
      providerAccountId: "PRIVATE-IBAN",
      name: "PRIVATE-ACCOUNT Savings",
      balanceCents: 1_234_567,
      kind: "bank",
    })
    .returning();
  let seq = 0;
  const tx = (month: number, amountCents: number, rawDescription: string) => ({
    userId: id,
    accountId: account!.id,
    externalId: `priv-${id}-${++seq}`,
    bookingDate: midMonth(-month),
    amountCents,
    rawDescription,
  });
  await d
    .insert(schema.transactions)
    .values(
      [1, 2, 3, 4].flatMap((m) => [
        tx(m, 300_000, "PRIVATE-EMPLOYER payroll"),
        tx(m, -150_000, "PRIVATE-MERCHANT groceries"),
      ]),
    );
  await d.insert(schema.investorProfiles).values({
    userId: id,
    ageRange: "35_44",
    horizon: "7_15y",
    riskTolerance: "hold",
    emergencyFundMonths: "3_6",
    dependents: "none",
    primaryGoal: "retirement",
    note: "PRIVATE-PROFILE-NOTE",
  });
  await d.insert(schema.goals).values({
    userId: id,
    title: "PRIVATE-GOAL wedding",
    targetCents: 200_000,
    deadline: new Date(Date.now() + 365 * 86_400_000),
  });
  await d
    .update(schema.investTransactions)
    .set({ notes: "PRIVATE-NOTE from my broker" })
    .where(eq(schema.investTransactions.userId, id));
  return id;
}

// ---------------------------------------------------------------------------
// A scripted model and a news feed
// ---------------------------------------------------------------------------

const h = (symbol: string, weight: number, stats: string[] = [], sources: string[] = []) => ({
  symbol,
  weight,
  reason: `Why ${symbol}`,
  stats,
  sources,
});

const ANSWERS: Record<Tier, AnalysisAnswer> = {
  conservative: {
    holdings: [h("WRLD.XETRA", 39), h("BOND.XETRA", 51), h("GOLD.XETRA", 5), h("CASH", 5)],
    summary: "A steady mix.",
    continuity: "First plan.",
    proposals: [],
  },
  moderate: {
    holdings: [
      h("WRLD.XETRA", 55, ["ret1y", "vol1y"], ["N1"]),
      h("TECH.XETRA", 3),
      h("ASML.AS", 2),
      h("BOND.XETRA", 30),
      h("GOLD.XETRA", 7),
      h("CASH", 3),
    ],
    summary: "Balanced, with a small satellite.",
    continuity: "First plan.",
    proposals: [],
  },
  aggressive: {
    holdings: [
      h("WRLD.XETRA", 70),
      h("TECH.XETRA", 4),
      h("ASML.AS", 4),
      h("BOND.XETRA", 15),
      h("GOLD.XETRA", 5),
      h("CASH", 2),
    ],
    summary: "Growth first.",
    continuity: "First plan.",
    proposals: [],
  },
};

interface Call {
  tier: Tier;
  instructions: string | undefined;
  prompt: string;
  numCtx: number | undefined;
  seed: number | undefined;
}

/** A resolver whose handles answer from `script`; records every call. */
function scripted(script: (tier: Tier, round: number) => AnalysisAnswer | Error) {
  const calls: Call[] = [];
  const rounds = new Map<Tier, number>();
  const resolveModel = async (): Promise<LlmHandle> => ({
    info: { provider: "ollama", model: "test-model", isLocal: true },
    generateText: async () => "",
    generateStructured: async <T>(call: {
      instructions?: string;
      prompt: string;
      numCtx?: number;
      seed?: number;
    }) => {
      const tier = /TIER: (\w+)/.exec(call.prompt)?.[1] as Tier;
      const { instructions, prompt, numCtx, seed } = call;
      calls.push({ tier, instructions, prompt, numCtx, seed });
      const round = rounds.get(tier) ?? 0;
      rounds.set(tier, round + 1);
      const answer = script(tier, round);
      if (answer instanceof Error) throw answer;
      return answer as T;
    },
    streamText: () => {
      throw new Error("not used");
    },
  });
  return { calls, resolveModel };
}

const rss = (items: { title: string; url: string; at: number }[]) =>
  `<rss version="2.0"><channel>${items
    .map(
      (i) =>
        `<item><title>${i.title}</title><link>${i.url}</link><pubDate>${new Date(i.at).toUTCString()}</pubDate></item>`,
    )
    .join("")}</channel></rss>`;

const newsFetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  // Only the general "stock market" topic has stories; every other feed is empty.
  if (url.includes("q=stock%20market")) {
    return new Response(
      rss([
        { title: "Stocks climb as rates ease", url: "https://news.example.com/a", at: NEWS_DAY },
        { title: "Bonds steady", url: "https://news.example.com/b", at: NEWS_DAY - 3_600_000 },
      ]),
    );
  }
  return new Response(rss([]));
}) as typeof fetch;

/** Synthetic macro data: the ECB's 10-year euro yield only; everything else has none. */
const dataFetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("SR_10Y")) {
    const day = new Date(NOW - 86_400_000).toISOString().slice(0, 10);
    return new Response(`KEY,FREQ,TIME_PERIOD,OBS_VALUE\nYC.B.U2.X,B,${day},3.1\n`);
  }
  return new Response("", { status: 404 });
}) as typeof fetch;

async function analyze(
  userId: number,
  useLlm: boolean,
  resolveModel?: () => Promise<LlmHandle>,
  now = NOW,
  provider: MarketDataProvider | null = null,
) {
  const { analysisId } = await startAnalysisRow(userId, "manual", now);
  await runAnalysis(
    { userId, analysisId, useLlm, now },
    {
      provider,
      resolveModel,
      modelDigest: async () => "abc123def456",
      newsFetch,
      dataFetch,
    },
  );
  const [row] = await fixture.db
    .select()
    .from(schema.investAnalyses)
    .where(eq(schema.investAnalyses.id, analysisId));
  return row!;
}

async function recs(userId: number) {
  return fixture.db
    .select({
      id: schema.investRecommendations.id,
      analysisId: schema.investRecommendations.analysisId,
      tier: schema.investRecommendations.tier,
      symbol: schema.investListings.symbol,
      origin: schema.investRecommendations.origin,
      sleeve: schema.investRecommendations.sleeve,
      weightBps: schema.investRecommendations.weightBps,
      rationale: schema.investRecommendations.rationale,
      sourcesJson: schema.investRecommendations.sourcesJson,
      keyStatsJson: schema.investRecommendations.keyStatsJson,
      status: schema.investRecommendations.status,
      priceAtRec: schema.investRecommendations.priceAtRec,
    })
    .from(schema.investRecommendations)
    .innerJoin(
      schema.investListings,
      eq(schema.investRecommendations.listingId, schema.investListings.id),
    )
    .where(eq(schema.investRecommendations.userId, userId))
    .orderBy(asc(schema.investRecommendations.id));
}

async function journal(userId: number) {
  return fixture.db
    .select({ type: schema.investJournal.type, payloadJson: schema.investJournal.payloadJson })
    .from(schema.investJournal)
    .where(eq(schema.investJournal.userId, userId))
    .orderBy(asc(schema.investJournal.id));
}

beforeAll(seedUniverse);

describe("analysis run", () => {
  it("stores the optimizer's plan for every tier when the model isn't used", async () => {
    const user = await newUser();
    const row = await analyze(user, false);
    expect(row).toMatchObject({ status: "skipped", skipReason: "llm_off", provider: null });
    expect(row.promptHash).toBeNull();
    expect(row.finishedAt).not.toBeNull();

    const rows = await recs(user);
    expect(new Set(rows.map((r) => r.origin))).toEqual(new Set(["quant"]));
    // Nothing here has enough peers to be scored, so there is no view to act on
    // and the optimizer gives the rules-based mix back.
    const conservative = rows.filter((r) => r.tier === "conservative");
    expect(conservative.map((r) => [r.symbol, r.weightBps])).toEqual([
      ["WRLD.XETRA", 3900],
      ["BOND.XETRA", 5100],
      ["GOLD.XETRA", 500],
    ]);
    // The rules-based mix stays on record: it is the track record's benchmark.
    expect(JSON.parse(row.baselineJson!).conservative.lines[0]).toMatchObject({
      symbol: "WRLD.XETRA",
      weightBps: 3900,
    });
    const quant = JSON.parse(row.inputsJson!).tiers.conservative.quant;
    expect(quant.weeks).toBeGreaterThanOrEqual(52);
    expect(quant.risk.volatility).toBeGreaterThan(0);
    // Cards carry the frozen stats, the pick reasons and the share of the risk.
    const stats = JSON.parse(conservative[0]!.keyStatsJson!);
    expect(stats.quant).toMatchObject({ score: null, riskShare: expect.any(Number) });
    expect(stats.pick).toEqual(["accumulating", "home_currency", "lowest_ter"]);
    expect(stats.stats.map((s: { key: string }) => s.key)).toContain("ret1y");
    expect(conservative[0]!.priceAtRec).toBeGreaterThan(0);
    expect((await journal(user)).map((j) => j.type)).toEqual(["analysis_run"]);
  });

  it("refines each tier with the model, then only reconfirms an unchanged plan", async () => {
    const user = await newUser({ holds: true });
    const model = scripted((tier) => ANSWERS[tier]);
    const row = await analyze(user, true, model.resolveModel);
    expect(row).toMatchObject({
      status: "ok",
      skipReason: null,
      provider: "ollama",
      model: "test-model",
      modelDigest: "abc123def456",
      repairs: 0,
    });
    expect(row.promptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(model.calls.map((c) => c.tier)).toEqual(["conservative", "moderate", "aggressive"]);
    expect(model.calls[0]).toMatchObject({ numCtx: 16_384, seed: expect.any(Number) });
    // The prompt carries the headline block and the holding, never amounts finer than 2 figures.
    const prompt = model.calls[1]!.prompt;
    expect(prompt).toContain("N1 | 2d | Stocks climb as rates ease");
    expect(prompt).toContain("HOLDINGS (percent of invested): WRLD.XETRA core_equity 100");
    expect(prompt).toMatch(
      /QUANT \(percent of portfolio\): WRLD\.XETRA .* \| volatility [\d.]+%\/y/,
    );
    // Macro series reach the MARKET line, and the run records its data completeness.
    expect(prompt).toContain("euro AAA government yields: 10y 3.10%");
    const inputs = JSON.parse(row.inputsJson ?? "{}") as {
      data?: { total: number; fresh: number };
    };
    expect(inputs.data?.total).toBeGreaterThan(0);

    const rows = await recs(user);
    const moderate = rows.filter((r) => r.tier === "moderate");
    expect(moderate.map((r) => [r.symbol, r.weightBps])).toEqual([
      ["WRLD.XETRA", 5500],
      ["TECH.XETRA", 300],
      ["ASML.AS", 200],
      ["BOND.XETRA", 3000],
      ["GOLD.XETRA", 700],
    ]);
    const world = moderate[0]!;
    expect(world).toMatchObject({ origin: "llm", rationale: "Why WRLD.XETRA", status: "active" });
    expect(JSON.parse(world.sourcesJson!)).toEqual([
      expect.objectContaining({ id: "N1", url: "https://news.example.com/a" }),
    ]);
    expect(JSON.parse(world.keyStatsJson!).stats.map((s: { key: string }) => s.key)).toEqual([
      "ret1y",
      "vol1y",
    ]);
    const output = JSON.parse(row.outputJson!);
    expect(output.moderate.summary).toBe("Balanced, with a small satellite.");

    // Same answers again: every tier is kept, nothing is superseded.
    const again = scripted((tier) => ANSWERS[tier]);
    const second = await analyze(user, true, again.resolveModel, NOW + 60_000);
    expect(second.status).toBe("ok");
    const after = await recs(user);
    expect(after).toHaveLength(rows.length);
    expect(after.every((r) => r.status === "active" && r.analysisId === row.id)).toBe(true);
    const types = (await journal(user)).map((j) => j.type);
    expect(types).toEqual([
      "analysis_run",
      "reconfirmed",
      "reconfirmed",
      "reconfirmed",
      "analysis_run",
    ]);
  });

  it("never builds the plan on a cheaper fund whose price is old", async () => {
    const d = fixture.db;
    const [sec] = await d
      .insert(schema.investSecurities)
      .values({
        name: "Old world fund",
        vehicle: "etf",
        domicile: "IE",
        isUcits: true,
        distribution: "acc",
        terBps: 3,
        exposureKey: "eq_global",
        sleeve: "core_equity",
        metadataSource: "seed",
      })
      .returning();
    const [listing] = await d
      .insert(schema.investListings)
      .values({
        symbol: "OLDW.XETRA",
        securityId: sec!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      })
      .returning();
    const bar = (day: string) => ({ listingId: listing!.id, day, close: 100 });
    try {
      await d.insert(schema.investPriceBars).values([bar("2026-11-10"), bar("2026-11-11")]);
      const user = await newUser();
      const preview = await getRecommendations(user, { now: NOW });
      await analyze(user, false);
      const funds = (await recs(user)).filter((r) => r.sleeve === "core_equity");
      expect(new Set(funds.map((r) => r.symbol))).toEqual(new Set(["WRLD.XETRA"]));
      expect(JSON.stringify(preview.tiers)).not.toContain("OLDW.XETRA");

      // The same fund with a current price is the cheapest one, and wins.
      await d.insert(schema.investPriceBars).values(bar("2026-11-19"));
      const later = await newUser();
      await analyze(later, false);
      expect((await recs(later)).map((r) => r.symbol)).toContain("OLDW.XETRA");
    } finally {
      await d
        .update(schema.investListings)
        .set({ status: "invalid" })
        .where(eq(schema.investListings.id, listing!.id));
    }
  });

  it("records every provider call, the check of proposed symbols included", async () => {
    const user = await newUser({ holds: true });
    let spent = 0;
    const searched: string[] = [];
    const call = async () => {
      spent += 1;
      return [];
    };
    const provider: MarketDataProvider = {
      id: "fake",
      usage: async () => ({ used: 15, dailyLimit: 20, extra: 0, day: "2026-11-20" }),
      dailyBars: call,
      intraday: async () => [],
      quotes: async () => new Map(),
      splits: call,
      dividends: call,
      search: async (query) => {
        searched.push(query);
        return call();
      },
    };
    // The refresh uses up the day but the reserve, which the check may spend.
    await fixture.db
      .update(schema.investListings)
      .set({ actionsFetchedAt: null, historyFetchedAt: null });
    const model = scripted((tier) => ({
      ...ANSWERS[tier],
      proposals: tier === "moderate" ? [{ symbol: "NEWCO.US", reason: "growth" }] : [],
    }));
    const row = await analyze(user, true, model.resolveModel, NOW, provider);
    expect(searched).toEqual(["NEWCO"]);
    const { data } = JSON.parse(row.inputsJson ?? "{}");
    expect(spent).toBe(4);
    expect(data).toMatchObject({ callsUsed: 4, callsLeft: 0 });
  });

  it("asks for a repair when an answer breaks the rules", async () => {
    const user = await newUser({ holds: true });
    const model = scripted((tier, round) =>
      tier === "moderate" && round === 0
        ? { ...ANSWERS.moderate, holdings: [h("WRLD.XETRA", 25), h("BOND.XETRA", 25)] }
        : ANSWERS[tier],
    );
    const row = await analyze(user, true, model.resolveModel);
    expect(row.status).toBe("ok");
    expect(row.repairs).toBe(1);
    const moderateCalls = model.calls.filter((c) => c.tier === "moderate");
    expect(moderateCalls).toHaveLength(2);
    expect(moderateCalls[1]!.prompt).toContain("PROBLEMS TO FIX:");
    expect(moderateCalls[1]!.prompt).toContain("The weights sum to 50%");
    const validation = JSON.parse(row.validationJson!);
    expect(validation.moderate).toMatchObject({ origin: "llm", repairs: 1, error: null });
  });

  it("keeps the optimizer's plan when no answer passes after two repairs", async () => {
    const user = await newUser({ holds: true });
    const model = scripted((tier) =>
      tier === "aggressive"
        ? { ...ANSWERS.aggressive, holdings: [h("NOPE.XETRA", 100)] }
        : ANSWERS[tier],
    );
    const row = await analyze(user, true, model.resolveModel);
    expect(model.calls.filter((c) => c.tier === "aggressive")).toHaveLength(3);
    expect(JSON.parse(row.validationJson!).aggressive).toMatchObject({
      origin: "quant",
      repairs: 2,
      error: "invalid_answer",
    });
    const aggressive = (await recs(user)).filter((r) => r.tier === "aggressive");
    expect(new Set(aggressive.map((r) => r.origin))).toEqual(new Set(["quant"]));
  });

  it("skips the model without cloud consent and stores the optimizer's plan", async () => {
    const user = await newUser({ holds: true });
    const row = await analyze(user, true, async () => {
      throw new CloudConsentRequired();
    });
    expect(row).toMatchObject({ status: "skipped", skipReason: "cloudConsentRequired" });
    expect((await recs(user)).every((r) => r.origin === "quant")).toBe(true);
  });

  it("stops at the first model failure and never lets an outage undo a reviewed plan", async () => {
    const user = await newUser({ holds: true });
    const first = await analyze(user, true, scripted((tier) => ANSWERS[tier]).resolveModel);
    const down = scripted(() => new Error("connect ECONNREFUSED 127.0.0.1:11434"));
    const row = await analyze(user, true, down.resolveModel, NOW + 60_000);
    expect(row).toMatchObject({ status: "skipped", skipReason: "llm_unavailable" });
    expect(down.calls).toHaveLength(1);
    // The model's plan stays current for every tier; the run only reconfirms it.
    const rows = await recs(user);
    expect(rows.every((r) => r.analysisId === first.id && r.status === "active")).toBe(true);
    const kept = (await journal(user)).filter((j) => j.type === "reconfirmed");
    expect(kept).toHaveLength(3);
  });

  it("starts one run per user and closes runs that died", async () => {
    const user = await newUser();
    const a = await startAnalysisRow(user, "manual", NOW);
    const b = await startAnalysisRow(user, "manual", NOW + 1_000);
    expect(b).toEqual({ analysisId: a.analysisId, reused: true });
    const c = await startAnalysisRow(user, "manual", NOW + STALE_RUN_MS + 1);
    expect(c.reused).toBe(false);
    const [old] = await fixture.db
      .select()
      .from(schema.investAnalyses)
      .where(eq(schema.investAnalyses.id, a.analysisId));
    expect(old).toMatchObject({ status: "failed", skipReason: "timed_out" });
  });
});

describe("prompt privacy", () => {
  it("sends no names, merchants, goals or notes, and money only to two figures", async () => {
    const user = await userWithPrivateData();
    const model = scripted((tier) => ANSWERS[tier]);
    const row = await analyze(user, true, model.resolveModel);
    expect(row.status).toBe("ok");
    expect(model.calls).toHaveLength(3);
    for (const call of model.calls) {
      expect(`${call.instructions}\n${call.prompt}`).not.toContain("PRIVATE-");
      const money = call.prompt.split("\n").find((l) => l.startsWith("MONEY")) ?? "";
      const amounts = [...money.matchAll(/≈ ([\d,]+)/g)].map((m) => m[1]!.replaceAll(",", ""));
      expect(amounts).toHaveLength(3);
      for (const amount of amounts) {
        expect(amount.replace(/0+$/, "").length, amount).toBeLessThanOrEqual(2);
      }
      // The bank balance did reach the sizing, so there was something to round.
      expect(Number(amounts[1])).toBeGreaterThan(0);
      expect(call.prompt).toContain("age=35_44");
    }
    // Nor does anything private reach the stored inputs.
    expect(row.inputsJson ?? "").not.toContain("PRIVATE-");
  });
});

describe("recommendation decisions", () => {
  it("dismisses and accepts only the user's own recommendations, with journal entries", async () => {
    const user = await newUser({ holds: true });
    const stranger = await newUser();
    await analyze(user, false);
    const rec = (await recs(user)).find((r) => r.symbol === "BOND.XETRA")!;

    await expect(decisions.dismissRecommendation(stranger, rec.id)).rejects.toMatchObject({
      code: "recommendation_not_found",
    });
    await decisions.dismissRecommendation(user, rec.id);
    await expect(decisions.dismissRecommendation(user, rec.id)).rejects.toMatchObject({
      code: "recommendation_not_active",
    });

    await expect(
      decisions.assertRecommendationFor(user, rec.id, securityIds.get("GOLD.XETRA")!),
    ).rejects.toMatchObject({ code: "recommendation_not_found" });
    await decisions.assertRecommendationFor(user, rec.id, securityIds.get("BOND.XETRA")!);

    const [txn] = await fixture.db
      .select({ id: schema.investTransactions.id })
      .from(schema.investTransactions)
      .where(eq(schema.investTransactions.userId, user));
    await decisions.acceptRecommendation(user, rec.id, txn!.id);
    await decisions.acceptRecommendation(user, rec.id, txn!.id);
    const [after] = await fixture.db
      .select({ status: schema.investRecommendations.status })
      .from(schema.investRecommendations)
      .where(eq(schema.investRecommendations.id, rec.id));
    expect(after!.status).toBe("accepted");
    const entries = await fixture.db
      .select({ type: schema.investJournal.type })
      .from(schema.investJournal)
      .where(
        and(
          eq(schema.investJournal.userId, user),
          eq(schema.investJournal.recommendationId, rec.id),
        ),
      );
    expect(entries.map((e) => e.type)).toEqual(["rec_dismissed", "rec_accepted"]);
  });
});

describe("recommendations view", () => {
  it("previews the baseline before any analysis, with stats and an example projection", async () => {
    const user = await newUser();
    const view = await getRecommendations(user, { now: NOW });
    expect(view.tiers.map((t) => [t.tier, t.source])).toEqual([
      ["conservative", "preview"],
      ["moderate", "preview"],
      ["aggressive", "preview"],
    ]);
    const moderate = view.tiers[1]!;
    expect(moderate.lines.map((l) => [l.symbol, l.weightBps, l.status])).toEqual([
      ["WRLD.XETRA", 6000, "preview"],
      ["BOND.XETRA", 3000, "preview"],
      ["GOLD.XETRA", 700, "preview"],
    ]);
    expect(moderate.lines[0]!.stats.map((s) => s.key)).toContain("ret1y");
    expect(moderate.weights.cash).toBe(300);
    expect(moderate.projection).toMatchObject({ illustrative: true, years: 7 });
    expect(view.llm).toMatchObject({ provider: "ollama", isLocal: true, consentNeeded: false });
    expect(view.lastAnalysis).toBeNull();
  });

  it("shows the saved plan with today's orders; dismissed lines become cash", async () => {
    const user = await newUser({ holds: true });
    const run = await analyze(user, true, scripted((tier) => ANSWERS[tier]).resolveModel);
    const tech = (await recs(user)).find(
      (r) => r.tier === "moderate" && r.symbol === "TECH.XETRA",
    )!;
    await decisions.dismissRecommendation(user, tech.id);

    const view = await getRecommendations(user, { now: NOW, newMoneyCents: 500_000 });
    expect(view.lastAnalysis).toMatchObject({ id: run.id, status: "ok" });
    const moderate = view.tiers.find((t) => t.tier === "moderate")!;
    expect(moderate).toMatchObject({ source: "saved", origin: "llm", analysisId: run.id });
    expect(moderate.summary).toBe("Balanced, with a small satellite.");
    const line = (symbol: string) => moderate.lines.find((l) => l.symbol === symbol)!;
    expect(line("TECH.XETRA")).toMatchObject({ status: "dismissed", inPlan: false, orderCents: 0 });
    // Its 3% joins the cash in the mix too, not only in the orders.
    expect(moderate.weights).toMatchObject({ satellite: 200, cash: 600 });
    expect(line("BOND.XETRA").orderCents).toBeGreaterThan(0);
    expect(line("WRLD.XETRA").sources[0]!.url).toBe("https://news.example.com/a");
    // Every cent of the new money is an order or cash.
    const buys = moderate.orders.lines.reduce((s, l) => s + Math.max(0, l.orderCents), 0);
    expect(buys + moderate.orders.cashCents).toBe(500_000);
    expect(moderate.projection.illustrative).toBe(false);
  });
});

describe("market lines", () => {
  it("describes trend, VIX, EUR/USD and breadth in plain numbers", () => {
    const lines = regimeLines({
      home: "EUR",
      bench: {
        symbol: "WRLD.XETRA",
        stats: {
          asOf: "2026-11-19",
          observations: 300,
          returns: { m1: 0.021, m3: null, m6: null, y1: -0.05, ytd: null, y3: null, y5: null },
          vol21: null,
          vol63: null,
          vol252: null,
          volRatio: null,
          maxDrawdown: null,
          drawdown52w: null,
          sma50: null,
          sma200: null,
          sma200Gap: -0.031,
          zLast: null,
        },
      },
      vix: 17.26,
      eurUsd: { now: 1.08, monthAgo: 1.1 },
      breadth: { above: 3, total: 4 },
    });
    expect(lines).toEqual([
      "WRLD.XETRA (core equity, in EUR): 1m +2.1%, 1y -5.0%, 3.1% below its 200-day average",
      "VIX 17.3",
      "EUR/USD 1.0800 (1m -1.8%)",
    ]);
  });
});

describe("shortlist", () => {
  const candidate = (symbol: string, baseline = false) =>
    ({ symbol, baseline }) as Parameters<typeof shortlist>[0][number];
  const list = [
    candidate("CORE", true),
    ...Array.from({ length: 14 }, (_, i) => candidate(`C${i}`)),
  ];
  const plan = (symbols: string[]) => ({
    lines: symbols.map((symbol) => ({ symbol, sleeve: "satellite" as const, weightPct: 2 })),
    risk: null,
  });

  it("keeps the optimizer's funds among fewer candidates", () => {
    const quant = plan(["CORE", "C13", "CASH"]);
    const short = shortlist(list, quant);
    expect(short.fewer.map((c) => c.symbol)).toEqual([
      "CORE",
      ...Array.from({ length: 10 }, (_, i) => `C${i}`),
      "C13",
    ]);
    expect(short.quant).toBe(quant);
  });

  it("leaves the optimizer's plan out when not all of it fits", () => {
    const short = shortlist(list, plan(list.slice(1).map((c) => c.symbol)));
    expect(short.fewer).toHaveLength(12);
    expect(short.quant).toBeNull();
  });
});
