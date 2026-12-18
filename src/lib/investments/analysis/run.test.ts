import { and, asc, eq, like } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
let viewer = 0;
vi.mock("@/lib/auth/session", () => ({ getCurrentSession: async () => ({ userId: viewer }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
/** Runs just before the proposals of a saved run are stored. */
let beforeStoring: (() => Promise<void>) | null = null;
vi.mock("../proposals", async (original) => {
  const real = await original<typeof import("../proposals")>();
  return {
    ...real,
    storeProposals: async (...args: Parameters<typeof real.storeProposals>) => {
      await beforeStoring?.();
      return real.storeProposals(...args);
    },
  };
});

const schema = await import("@/db/schema");
const { allowedModelForUser, CloudConsentRequired, LlmBadAnswer } = await import(
  "@/lib/llm/gateway"
);
const {
  MODEL_TIME_MS,
  closedRunMessage,
  runAnalysis,
  startAnalysisRow,
  regimeFacts,
  STALE_RUN_MS,
} = await import("./run");
const { getRecommendations } = await import("../recommendations");
const { analysisStatusAction } = await import("../recommend-actions");
const decisions = await import("./decisions");
const { TIERS } = await import("../types");
type LlmHandle = import("@/lib/llm/gateway").LlmHandle;
type LlmPurpose = import("@/lib/llm/gateway").LlmPurpose;
type MarketDataProvider = import("../providers/market-data").MarketDataProvider;
type ExplainAnswer = import("./schema").ExplainAnswer;
type Stage = import("./stages").Stage;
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

async function seedUniverse(instruments: readonly Instrument[] = INSTRUMENTS) {
  const days = weekdays(300, "2026-11-19");
  for (const [k, inst] of instruments.entries()) {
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

const says = (text: string, ...cites: string[]) => ({ text, cites });

/** An explanation that covers every instrument of any tier; the ones not in the plan are dropped. */
const EXPLAINED: ExplainAnswer = {
  holdings: [
    {
      symbol: "WRLD.XETRA",
      claims: [
        says("It rose over the year.", "S:WRLD.XETRA.ret1y", "S:WRLD.XETRA.vol1y"),
        says("Rates eased.", "N1"),
      ],
    },
    ...["BOND.XETRA", "GOLD.XETRA", "TECH.XETRA", "ASML.AS"].map((symbol) => ({
      symbol,
      claims: [says(`Why ${symbol}`)],
    })),
  ],
  summary: [says("A balanced mix.")],
  continuity: [],
  proposals: [],
};

interface Call {
  stage: Stage;
  tier: Tier | null;
  instructions: string | undefined;
  prompt: string;
  numCtx: number | undefined;
  seed: number | undefined;
}

type Reply = unknown | Error;
/** What each stage answers; by default, opinions and words that pass every check. */
interface Script {
  brief?: (call: Call) => Reply;
  research?: (call: Call) => Reply;
  explain?: (tier: Tier, round: number) => Reply;
  critic?: (call: Call) => Reply;
}

function stageOf(prompt: string): Stage {
  if (prompt.startsWith("TIER: ")) return "explain";
  if (prompt.startsWith("INSTRUMENTS:")) return "research";
  return prompt.includes("CLAIMS (data):") ? "critic" : "brief";
}

const symbolsOf = (prompt: string) =>
  [...prompt.matchAll(/^- ([A-Z0-9]+\.[A-Z]+) \|/gm)].map((m) => m[1] as string);

const DEFAULTS: Required<Script> = {
  brief: () => ({
    regime: "supportive",
    drivers: [says("Shares are rising.", "M:trend")],
    exposures: [],
  }),
  research: ({ prompt }) => ({
    instruments: symbolsOf(prompt).map((symbol) => ({
      symbol,
      view: 1,
      confidence: 0.6,
      thesis: `${symbol} has momentum.`,
      risks: "It swings.",
      cites: [`S:${symbol}.ret1y`],
    })),
  }),
  explain: () => EXPLAINED,
  critic: ({ prompt }) => ({
    checks: [...prompt.matchAll(/^(C\d+) \|/gm)].map((m) => ({
      claim: m[1],
      verdict: "supported",
      problem: "",
    })),
  }),
};

const LOCAL = { provider: "ollama", model: "test-model", isLocal: true } as const;
const CLOUD = { provider: "anthropic", model: "claude-opus-5-5", isLocal: false } as const;

/** The model each scripted resolver stands for: what the user has in settings. */
const infos = new WeakMap<object, LlmHandle["info"]>();

/** A resolver whose handles answer from `script`; records every call. */
function scripted(script: Script = {}, info: LlmHandle["info"] = LOCAL) {
  const calls: Call[] = [];
  const rounds = new Map<Tier, number>();
  const reply = (call: Call): Reply => {
    if (call.stage !== "explain") return (script[call.stage] ?? DEFAULTS[call.stage])(call);
    const tier = call.tier as Tier;
    const round = rounds.get(tier) ?? 0;
    rounds.set(tier, round + 1);
    return (script.explain ?? DEFAULTS.explain)(tier, round);
  };
  const resolveModel = async (): Promise<LlmHandle> => ({
    info,
    generateText: async () => "",
    generateStructured: async <T>(req: {
      instructions?: string;
      prompt: string;
      numCtx?: number;
      seed?: number;
      onUsage?: (u: { inputTokens: number; outputTokens: number }) => void;
    }) => {
      const { instructions, prompt, numCtx, seed } = req;
      const tier = (/^TIER: (\w+)/.exec(prompt)?.[1] ?? null) as Tier | null;
      const call = { stage: stageOf(prompt), tier, instructions, prompt, numCtx, seed };
      calls.push(call);
      req.onUsage?.({ inputTokens: 1_000, outputTokens: 500 });
      const answer = await reply(call);
      if (answer instanceof Error) throw answer;
      return answer as T;
    },
    streamText: () => {
      throw new Error("not used");
    },
  });
  infos.set(resolveModel, info);
  const count = (stage: Stage) => calls.filter((c) => c.stage === stage).length;
  return { calls, count, resolveModel };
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
  resolveModel?: (userId: number, purpose: LlmPurpose) => Promise<LlmHandle>,
  now = NOW,
  provider: MarketDataProvider | null = null,
  allowedModel?: () => Promise<LlmHandle["info"]>,
) {
  const modelInfo = async () => (resolveModel && infos.get(resolveModel)) ?? LOCAL;
  const { analysisId } = await startAnalysisRow(userId, "manual", now);
  await runAnalysis(
    { userId, analysisId, useLlm, now },
    {
      provider,
      resolveModel,
      modelInfo,
      allowedModel: allowedModel ?? modelInfo,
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

beforeAll(() => seedUniverse());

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

  it("has a local model explain the plan code made, then only reconfirms it", async () => {
    const user = await newUser({ holds: true });
    const model = scripted();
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
    // One call per tier and nothing else: no research, no check by itself.
    expect(model.calls.map((c) => c.tier)).toEqual(["conservative", "moderate", "aggressive"]);
    expect(model.calls[0]).toMatchObject({ numCtx: 16_384, seed: expect.any(Number) });
    const prompt = model.calls[1]!.prompt;
    expect(prompt).toMatch(/N\d+ \| 2d \| Stocks climb as rates ease/);
    expect(prompt).toContain("HOLDINGS (percent of invested): WRLD.XETRA core_equity 100");
    expect(prompt).toMatch(/R:moderate\.vol \| the plan's volatility is [\d.]+% a year/);
    expect(prompt).toContain("M:eur_yields | euro AAA government yields: 10y 3.10%");
    const inputs = JSON.parse(row.inputsJson ?? "{}") as {
      data?: { total: number; fresh: number };
    };
    expect(inputs.data?.total).toBeGreaterThan(0);

    const rows = await recs(user);
    const without = await newUser({ holds: true });
    await analyze(without, false);
    const weights = (r: Awaited<ReturnType<typeof recs>>) =>
      r.map((x) => [x.tier, x.symbol, x.weightBps]);
    // The same weights as without a model: it only adds the words.
    expect(weights(rows)).toEqual(weights(await recs(without)));
    const world = rows.find((r) => r.tier === "moderate")!;
    expect(world).toMatchObject({
      origin: "llm",
      rationale: "It rose over the year. Rates eased.",
      status: "active",
    });
    expect(JSON.parse(world.sourcesJson!)).toEqual([
      expect.objectContaining({ id: "N1", url: "https://news.example.com/a" }),
    ]);
    expect(JSON.parse(world.keyStatsJson!).stats.map((x: { key: string }) => x.key)).toEqual([
      "ret1y",
      "vol1y",
    ]);
    const output = JSON.parse(row.outputJson!);
    expect(output.moderate).toMatchObject({ summary: "A balanced mix.", rated: 0 });
    expect(output.moderate.claims.holdings["WRLD.XETRA"][1]).toEqual(says("Rates eased.", "N1"));
    expect(JSON.parse(row.usageJson!)).toMatchObject({
      calls: 3,
      inputTokens: 3_000,
      outputTokens: 1_500,
      costUsd: 0,
    });
    const view = await getRecommendations(user, { now: NOW });
    expect(view.tiers[1]).toMatchObject({ origin: "llm", aiRole: "words" });

    // Same answers again: every tier is kept, nothing is superseded.
    const second = await analyze(user, true, scripted().resolveModel, NOW + 60_000);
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

  it("runs every stage on a cloud model, whose ratings reach the optimizer as weak views", async () => {
    const user = await newUser({ holds: true });
    const model = scripted({}, CLOUD);
    const row = await analyze(user, true, model.resolveModel);
    expect(row.status).toBe("ok");
    expect(["brief", "research", "explain", "critic"].map((s) => model.count(s as Stage))).toEqual([
      3, 3, 3, 3,
    ]);
    const { quant } = JSON.parse(row.inputsJson!).tiers.aggressive;
    const ai = quant.views.filter((v: { source: string }) => v.source === "ai");
    expect(ai.map((v: { symbol: string }) => v.symbol).sort()).toEqual(["ASML.AS", "TECH.XETRA"]);
    for (const v of ai) {
      expect(v.excess).toBeGreaterThan(0);
      expect(v.excess).toBeLessThanOrEqual(0.02);
      expect(v.confidence).toBeLessThanOrEqual(0.4);
    }
    const output = JSON.parse(row.outputJson!);
    expect(output.brief).toMatchObject({ regime: "supportive", samples: 3 });
    expect(output.research["ASML.AS"]).toMatchObject({ view: 1, samples: 3 });
    // The brief reaches the page in the user's language, with what it rests on.
    const asked = model.calls.find((c) => c.stage === "brief")!.prompt;
    expect(asked).toContain("Write every text in Spanish.");
    // Each step's plan is on record, so its part in the result can be measured.
    const { code, final } = output.aggressive.plans;
    expect(code.map((l: number[]) => l[0])).toContain(listingIds.get("WRLD.XETRA"));
    const shown = (await recs(user)).filter((r) => r.tier === "aggressive");
    expect(final).toEqual(shown.map((r) => [listingIds.get(r.symbol), r.weightBps]));
    // No opinion is old enough to be checked: the AI keeps its starting weight.
    expect(JSON.parse(row.inputsJson!).calibration).toMatchObject({ factor: 1, measured: false });
    expect(JSON.parse(row.validationJson!).moderate.critic).toMatchObject({ rejected: 0 });
    const usage = JSON.parse(row.usageJson!);
    expect(usage).toMatchObject({ calls: 12, stages: { research: { calls: 3 } } });
    expect(usage.costUsd).toBeCloseTo(12 * 0.014);
    const view = await getRecommendations(user, { now: NOW });
    expect(view.tiers[2]).toMatchObject({ origin: "llm", aiRole: "views" });
    expect(view.lastAnalysis?.usage).toMatchObject({ calls: 12, tokens: 18_000 });
    expect(view.brief?.view.regime).toBe("supportive");
    expect(view.brief?.view.drivers[0]?.sources.length).toBeGreaterThan(0);
    expect(view.tiers[2]?.change).toMatchObject({ decision: "replace", reason: "first" });

    // The same facts the same day: the research is reused, not paid for again.
    const again = scripted({}, CLOUD);
    const second = await analyze(user, true, again.resolveModel, NOW + 60_000);
    expect(again.count("research")).toBe(0);
    expect(JSON.parse(second.outputJson!).reused).toBe(2);
    // The same plan again: kept, with nothing to list.
    const kept = await getRecommendations(user, { now: NOW + 60_000 });
    expect(kept.tiers[2]?.change).toEqual({
      decision: "keep",
      reason: null,
      worth: null,
      lines: [],
    });
    // The next day it is asked again.
    const tomorrow = scripted({}, CLOUD);
    await analyze(user, true, tomorrow.resolveModel, NOW + 86_400_000);
    expect(tomorrow.count("research")).toBe(3);
  });

  it("throws away half-finished research when the model goes down", async () => {
    const user = await newUser({ holds: true });
    const model = scripted({ research: () => new Error("connect ETIMEDOUT") }, CLOUD);
    const row = await analyze(user, true, model.resolveModel);
    expect(row).toMatchObject({ status: "skipped", skipReason: "llm_unavailable" });
    expect(model.count("explain")).toBe(0);
    const saved = await recs(user);
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.every((r) => r.origin === "quant")).toBe(true);
    expect(JSON.parse(row.usageJson!).calls).toBe(6);
  });

  it("throws away the batches that were done when a later one fails", async () => {
    const extra = Array.from(
      { length: 8 },
      (_, i): Instrument => ({
        symbol: `XTRA${i}.AS`,
        exchange: "AS",
        vehicle: "stock",
        sleeve: "satellite",
        exposureKey: "single_stock",
        base: 50 + i,
        drift: 0.0005,
      }),
    );
    await seedUniverse(extra);
    try {
      const user = await newUser({ holds: true });
      let batch = "";
      const model = scripted(
        {
          research: (call) => {
            batch ||= call.prompt;
            return call.prompt === batch ? DEFAULTS.research(call) : new Error("connect ETIMEDOUT");
          },
        },
        CLOUD,
      );
      const row = await analyze(user, true, model.resolveModel);
      expect(model.count("research")).toBe(6);
      expect(symbolsOf(batch).length).toBeGreaterThanOrEqual(8);
      expect(row).toMatchObject({ status: "skipped", skipReason: "llm_unavailable" });
      const saved = await recs(user);
      expect(saved.length).toBeGreaterThan(0);
      expect(saved.every((r) => r.origin === "quant")).toBe(true);
      const { tiers } = JSON.parse(row.inputsJson!);
      const views = TIERS.flatMap((t) => tiers[t].quant.views as { source: string }[]);
      expect(views.filter((v) => v.source === "ai")).toEqual([]);
    } finally {
      await fixture.db
        .update(schema.investListings)
        .set({ status: "invalid" })
        .where(like(schema.investListings.symbol, "XTRA%"));
    }
  });

  it("keeps the words of a tier that was done when the next one fails", async () => {
    const user = await newUser({ holds: true });
    const model = scripted(
      { explain: (tier) => (tier === "moderate" ? new Error("connect ETIMEDOUT") : EXPLAINED) },
      CLOUD,
    );
    await analyze(user, true, model.resolveModel);
    const view = await getRecommendations(user, { now: NOW });
    expect(view.tiers.map((t) => t.summary)).toEqual(["A balanced mix.", null, null]);
    expect(model.count("critic")).toBe(1);
  });

  it("stops when the user changes the model halfway, and stores nothing under the wrong one", async () => {
    const user = await newUser({ holds: true });
    const first = scripted({}, CLOUD);
    const other = scripted({}, { ...CLOUD, model: "claude-haiku-5-5" });
    const resolveModel = (_: number, purpose: LlmPurpose) =>
      purpose === "invest-brief" ? first.resolveModel() : other.resolveModel();
    infos.set(resolveModel, CLOUD);
    const row = await analyze(user, true, resolveModel);
    expect(row).toMatchObject({ skipReason: "model_changed", model: CLOUD.model });
    expect(other.calls).toEqual([]);
    expect(JSON.parse(row.outputJson!).research).toBeUndefined();
  });

  it("sends no rewrite to a provider the user left while the critic was answering", async () => {
    const user = await newUser({ holds: true });
    let now: LlmHandle["info"] = CLOUD;
    const model = scripted(
      {
        critic: () => {
          now = LOCAL;
          return { checks: [] };
        },
      },
      CLOUD,
    );
    const row = await analyze(user, true, model.resolveModel, NOW, null, async () => now);
    expect(model.calls.at(-1)?.stage).toBe("critic");
    expect(model.count("explain")).toBe(1);
    expect(JSON.parse(row.validationJson!).conservative.error).toBe("model_changed");
  });

  it("stops sending when the user takes back their consent", async () => {
    const user = await newUser({ holds: true });
    const model = scripted({}, CLOUD);
    const row = await analyze(user, true, model.resolveModel, NOW, null, async () => {
      throw new CloudConsentRequired();
    });
    expect(model.calls).toEqual([]);
    expect(row).toMatchObject({ status: "skipped", skipReason: "cloudConsentRequired" });
  });

  it("skips a consent given for another model, and runs once this one is consented", async () => {
    testEnv.ANTHROPIC_API_KEY = "test-key";
    try {
      const user = await newUser({ holds: true });
      const consent = (provider: string, model: string) =>
        fixture.db
          .update(schema.users)
          .set({
            llmProvider: CLOUD.provider,
            llmModel: CLOUD.model,
            cloudLlmConsentAt: new Date(NOW),
            cloudLlmConsentProvider: provider,
            cloudLlmConsentModel: model,
          })
          .where(eq(schema.users.id, user));
      // The real check the run makes before each call, not a stand-in.
      const allowed = () => allowedModelForUser(user);

      await consent("anthropic", "claude-haiku-5-5");
      const refused = scripted({}, CLOUD);
      const skipped = await analyze(user, true, refused.resolveModel, NOW, null, allowed);
      expect(refused.calls).toEqual([]);
      expect(skipped).toMatchObject({ status: "skipped", skipReason: "cloudConsentRequired" });

      await consent(CLOUD.provider, CLOUD.model);
      const model = scripted({}, CLOUD);
      const row = await analyze(user, true, model.resolveModel, NOW + 60_000, null, allowed);
      expect(model.calls.length).toBeGreaterThan(0);
      expect(row.status).not.toBe("skipped");
    } finally {
      delete testEnv.ANTHROPIC_API_KEY;
    }
  });

  it("asks a local model only for explanations, and uses none of the brief's quota", async () => {
    const user = await newUser({ holds: true });
    const local = scripted();
    const purposes: LlmPurpose[] = [];
    const resolveModel = (_: number, purpose: LlmPurpose) => {
      purposes.push(purpose);
      return local.resolveModel();
    };
    await analyze(user, true, resolveModel);
    expect(new Set(purposes)).toEqual(new Set(["invest-explain"]));
  });

  it("keeps the rated plans and says so when the model goes down before explaining them", async () => {
    const user = await newUser({ holds: true });
    const model = scripted({ explain: () => new Error("connect ETIMEDOUT") }, CLOUD);
    const row = await analyze(user, true, model.resolveModel);
    expect(row.status).toBe("ok");
    expect(model.count("explain")).toBe(1);
    const view = await getRecommendations(user, { now: NOW });
    expect(view.tiers[2]).toMatchObject({
      aiRole: "views",
      summary: null,
      modelNote: "interrupted",
    });
  });

  it("shows no cloud explanation that wasn't checked, and adds it once it is", async () => {
    const user = await newUser({ holds: true });
    const down = scripted({ critic: () => new Error("connect ETIMEDOUT") }, CLOUD);
    const row = await analyze(user, true, down.resolveModel);
    expect(row.status).toBe("ok");
    expect((await recs(user)).every((r) => r.rationale === null)).toBe(true);
    const before = await getRecommendations(user, { now: NOW });
    expect(before.tiers[2]).toMatchObject({
      origin: "llm",
      summary: null,
      modelNote: "interrupted",
    });

    const unusable = scripted({ critic: () => new LlmBadAnswer("no") }, CLOUD);
    await analyze(user, true, unusable.resolveModel, NOW + 60_000);
    const still = await getRecommendations(user, { now: NOW + 60_000 });
    expect(still.tiers[2]).toMatchObject({ summary: null, modelNote: "invalid_answer" });

    // Same weights, now explained: the words arrive with the next complete run.
    await analyze(user, true, scripted({}, CLOUD).resolveModel, NOW + 120_000);
    const after = await getRecommendations(user, { now: NOW + 120_000 });
    expect(after.tiers[2]?.modelNote).toBeNull();
    expect(after.tiers.every((t) => t.summary !== null)).toBe(true);
  });

  it("leaves out what the critic rejects", async () => {
    const user = await newUser({ holds: true });
    const model = scripted(
      {
        critic: (call) => {
          const all = DEFAULTS.critic(call) as { checks: { claim: string; verdict: string }[] };
          const bad = /^(C\d+) \| about WRLD\.XETRA \| Rates eased/m.exec(call.prompt)?.[1];
          return {
            checks: all.checks.map((c) => (c.claim === bad ? { ...c, verdict: "unsupported" } : c)),
          };
        },
      },
      CLOUD,
    );
    const row = await analyze(user, true, model.resolveModel);
    const world = (await recs(user)).find((r) => r.symbol === "WRLD.XETRA")!;
    expect(world.rationale).toBe("It rose over the year.");
    // The rewrite repeated the claim, so it was never checked twice.
    expect(JSON.parse(row.validationJson!).moderate.critic).toMatchObject({
      rejected: 1,
      dropped: 1,
    });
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
    const model = scripted({
      explain: (tier) => ({
        ...EXPLAINED,
        proposals: tier === "moderate" ? [{ symbol: "NEWCO.US", reason: "growth" }] : [],
      }),
    });
    const row = await analyze(user, true, model.resolveModel, NOW, provider);
    expect(searched).toEqual(["NEWCO"]);
    const { data } = JSON.parse(row.inputsJson ?? "{}");
    expect(spent).toBe(4);
    expect(data).toMatchObject({ callsUsed: 4, callsLeft: 0 });
  });

  it("asks for a repair when an answer breaks the rules", async () => {
    const user = await newUser({ holds: true });
    const model = scripted({
      explain: (tier, round) =>
        tier === "moderate" && round === 0
          ? { ...EXPLAINED, summary: [says("It will return 9% a year.")] }
          : EXPLAINED,
    });
    const row = await analyze(user, true, model.resolveModel);
    expect(row.status).toBe("ok");
    expect(row.repairs).toBe(1);
    const moderateCalls = model.calls.filter((c) => c.tier === "moderate");
    expect(moderateCalls).toHaveLength(2);
    expect(moderateCalls[1]!.prompt).toContain("PROBLEMS TO FIX:");
    expect(moderateCalls[1]!.prompt).toContain("has a number but cites no known fact");
    const validation = JSON.parse(row.validationJson!);
    expect(validation.moderate).toMatchObject({ origin: "llm", repairs: 1, error: null });
  });

  it("keeps the optimizer's plan, without words, when no explanation passes", async () => {
    const user = await newUser({ holds: true });
    const model = scripted({
      explain: (tier) =>
        tier === "aggressive"
          ? { holdings: [], summary: [], continuity: [], proposals: [] }
          : EXPLAINED,
    });
    const row = await analyze(user, true, model.resolveModel);
    expect(model.calls.filter((c) => c.tier === "aggressive")).toHaveLength(2);
    expect(JSON.parse(row.validationJson!).aggressive).toMatchObject({
      origin: "quant",
      repairs: 1,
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
    const first = await analyze(user, true, scripted().resolveModel);
    const down = scripted({ explain: () => new Error("connect ECONNREFUSED 127.0.0.1:11434") });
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

describe("the status poll", () => {
  it("says a run is done only once its proposals are stored", async () => {
    const user = await newUser({ holds: true });
    viewer = user;
    let during: unknown;
    let stored: string | undefined;
    beforeStoring = async () => {
      const [row] = await fixture.db
        .select({ id: schema.investAnalyses.id, status: schema.investAnalyses.status })
        .from(schema.investAnalyses)
        .where(eq(schema.investAnalyses.userId, user));
      stored = row?.status;
      during = await analysisStatusAction(row!.id);
    };
    try {
      const row = await analyze(user, true, scripted().resolveModel);
      expect(stored).toBe("ok");
      expect(during).toMatchObject({ ok: true, data: { status: "running", step: "saving" } });
      expect(await analysisStatusAction(row.id)).toMatchObject({
        ok: true,
        data: { status: "ok", step: null },
      });
    } finally {
      beforeStoring = null;
    }
  });
});

describe("a slow run", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Moves the clock on while the model answers. */
  function slowClock() {
    const real = Date.now.bind(Date);
    let extra = 0;
    vi.spyOn(Date, "now").mockImplementation(() => real() + extra);
    return (ms: number) => {
      extra += ms;
    };
  }

  it("saves the plan with the words it has when the model's time is up", async () => {
    const user = await newUser({ holds: true });
    const pass = slowClock();
    const model = scripted({
      explain: () => {
        pass(MODEL_TIME_MS);
        return EXPLAINED;
      },
    });
    const row = await analyze(user, true, model.resolveModel);
    expect(model.calls).toHaveLength(1);
    expect(row.status).toBe("ok");
    expect(JSON.parse(row.validationJson!).aggressive.error).toBe("out_of_time");
    const view = await getRecommendations(user, { now: NOW });
    expect(view.tiers.map((t) => t.summary)).toEqual(["A balanced mix.", null, null]);
  });

  it("saves nothing once it was reported as timed out", async () => {
    const user = await newUser({ holds: true });
    const pass = slowClock();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const model = scripted({
      explain: () => {
        pass(STALE_RUN_MS);
        return EXPLAINED;
      },
    });
    const row = await analyze(user, true, model.resolveModel);
    expect(row).toMatchObject({ status: "failed", skipReason: "timed_out", outputJson: null });
    // Logged as a timeout, not as the database's constraint error.
    expect(error).not.toHaveBeenCalledWith("[investments] analysis failed:", expect.anything());
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\[investments\] analysis \d+ not saved: it ran \d+ min, past the 60-min limit/,
      ),
    );
    expect(await recs(user)).toEqual([]);
    expect(await journal(user)).toEqual([]);
  });

  it("proposes instruments only when the run was saved", async () => {
    const pass = slowClock();
    let delay = STALE_RUN_MS;
    const provider: MarketDataProvider = {
      id: "fake",
      dailyBars: async () => [],
      intraday: async () => [],
      quotes: async () => new Map(),
      splits: async () => [],
      dividends: async () => [],
      search: async (code) => {
        // The run times out while its last check is under way.
        pass(delay);
        return [
          {
            symbol: `${code}.US`,
            code,
            exchange: "US",
            name: "Newco Inc",
            type: "Common Stock",
            country: "USA",
            currency: "USD",
            isin: null,
          },
        ];
      },
    };
    const model = () =>
      scripted({
        explain: (tier) => ({
          ...EXPLAINED,
          proposals: tier === "moderate" ? [{ symbol: "NEWCO.US", reason: "growth" }] : [],
        }),
      }).resolveModel;
    const stored = () =>
      fixture.db
        .select()
        .from(schema.investListings)
        .where(eq(schema.investListings.symbol, "NEWCO.US"));
    const user = await newUser({ holds: true });

    const late = await analyze(user, true, model(), NOW, provider);
    expect(late).toMatchObject({ status: "failed", skipReason: "timed_out" });
    expect(await journal(user)).toEqual([]);
    expect(await stored()).toEqual([]);

    delay = 0;
    const saved = await analyze(user, true, model(), NOW, provider);
    expect(saved.status).toBe("ok");
    expect((await journal(user)).filter((j) => j.type === "security_proposed")).toHaveLength(1);
    expect(await stored()).toHaveLength(1);
  });

  it("leaves the plan of the run that took its place alone", async () => {
    const user = await newUser({ holds: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const later = NOW + STALE_RUN_MS + 1;
    let newer: number | null = null;
    const model = scripted({
      explain: async () => {
        newer ??= (await analyze(user, false, undefined, later)).id;
        return EXPLAINED;
      },
    });
    const old = await analyze(user, true, model.resolveModel);
    expect(old).toMatchObject({ status: "failed", skipReason: "timed_out", outputJson: null });
    const rows = await recs(user);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.analysisId === newer && r.status === "active")).toBe(true);
    expect((await journal(user)).filter((j) => j.type === "analysis_run")).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^\[investments\] analysis \d+ not saved: it was closed after \d+ min/),
    );
  });

  it("says how long a closed run ran, and whether it was past the limit", () => {
    expect(closedRunMessage(9, 68 * 60_000)).toBe(
      "[investments] analysis 9 not saved: it ran 68 min, past the 60-min limit (the machine may have slept)",
    );
    expect(closedRunMessage(9, 2 * 60_000)).toBe(
      "[investments] analysis 9 not saved: it was closed after 2 min, before it could save",
    );
  });
});

describe("prompt privacy", () => {
  it("sends no names, merchants, goals or notes, and money only to two figures", async () => {
    const user = await userWithPrivateData();
    const summary = [says("It leaves room for your savings.", "I:money")];
    const model = scripted({ explain: () => ({ ...EXPLAINED, summary }) }, CLOUD);
    const row = await analyze(user, true, model.resolveModel);
    expect(row.status).toBe("ok");
    for (const call of model.calls) {
      expect(`${call.instructions}\n${call.prompt}`).not.toContain("PRIVATE-");
      // The questions about public data don't know there is an investor at all.
      if (call.stage === "brief" || call.stage === "research") {
        expect(call.prompt).not.toMatch(/I:|HOLDINGS|age=/);
      }
    }
    // The critic gets the rounded fact a claim cites, and nothing else about the investor.
    const checked = model.calls.filter((c) => c.stage === "critic");
    expect(checked).toHaveLength(3);
    for (const { prompt } of checked) {
      expect(prompt).toMatch(/fact I:money: MONEY \(rounded, EUR\)/);
      expect(prompt).not.toMatch(/I:(?!money)|HOLDINGS|age=|12,?345/);
    }
    const explained = model.calls.filter((c) => c.stage === "explain");
    expect(explained).toHaveLength(3);
    for (const call of explained) {
      const money = call.prompt.split("\n").find((l) => l.startsWith("- I:money")) ?? "";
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
    const run = await analyze(user, true, scripted().resolveModel);
    const gold = (await recs(user)).find(
      (r) => r.tier === "moderate" && r.symbol === "GOLD.XETRA",
    )!;
    await decisions.dismissRecommendation(user, gold.id);

    const view = await getRecommendations(user, { now: NOW, newMoneyCents: 500_000 });
    expect(view.lastAnalysis).toMatchObject({ id: run.id, status: "ok" });
    const moderate = view.tiers.find((t) => t.tier === "moderate")!;
    expect(moderate).toMatchObject({ source: "saved", origin: "llm", analysisId: run.id });
    expect(moderate.summary).toBe("A balanced mix.");
    const line = (symbol: string) => moderate.lines.find((l) => l.symbol === symbol)!;
    expect(line("GOLD.XETRA")).toMatchObject({ status: "dismissed", inPlan: false, orderCents: 0 });
    // Its 7% joins the cash in the mix too, not only in the orders.
    expect(moderate.weights).toMatchObject({ real_assets: 0, cash: 1000 });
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
    const facts = regimeFacts({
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
    expect(facts.map((f) => f.key)).toEqual(["trend", "vix", "eurusd"]);
    expect(facts.map((f) => f.text)).toEqual([
      "WRLD.XETRA (core equity, in EUR): 1m +2.1%, 1y -5.0%, 3.1% below its 200-day average",
      "VIX 17.3",
      "EUR/USD 1.0800 (1m -1.8%)",
    ]);
  });
});
