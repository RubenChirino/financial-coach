import { describe, expect, it, vi } from "vitest";
import type { LlmHandle } from "@/lib/llm/gateway";
import { createTestDb } from "@/test/db-fixture";
import { universe } from "@/test/invest-fixtures";
import { TIER_SPECS } from "../tiers";
import type { Explanation } from "./claims";
import { type Evidence, headlineEvidence, instrumentEvidence, registryOf } from "./evidence";
import type { ExplainRequest, StageContext } from "./stages";

// The gateway opens the database when it loads.
const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { LlmBadAnswer, LlmPromptTooLong } = await import("@/lib/llm/gateway");
const { critique, explain, OutOfTime, runBrief, runResearch, usageMeter } = await import(
  "./stages"
);

type Answer = unknown | Error;

/** A model that answers from a list, in order; records the prompts. */
function model(answers: Answer[], used = { inputTokens: 1_000, outputTokens: 1_000 }) {
  const prompts: string[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const handle: LlmHandle = {
    info: { provider: "anthropic", model: "claude-opus-5-5", isLocal: false },
    generateText: async () => "",
    generateStructured: async <T>(call: {
      prompt: string;
      abortSignal?: AbortSignal;
      onUsage?: (u: { inputTokens: number; outputTokens: number }) => void;
    }) => {
      prompts.push(call.prompt);
      signals.push(call.abortSignal);
      call.onUsage?.(used);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next as T;
    },
    streamText: () => {
      throw new Error("not used");
    },
  };
  const ctx: StageContext = {
    model: handle.info,
    meter: usageMeter(),
    numCtx: 16_384,
    resolve: async () => handle,
    confirm: async () => {},
    deadline: new AbortController().signal,
  };
  return { ctx, handle, prompts, signals };
}

const { items } = universe();
const stock = { ...items.asml, kind: "stock" as const };
const item = {
  candidate: stock,
  facts: instrumentEvidence(stock),
  versus: {
    symbol: "WRLD.XETRA",
    facts: instrumentEvidence({ ...items.wrld, kind: "core" as const }),
  },
  headlines: [],
} as unknown as Parameters<typeof runResearch>[1][number];
const registry = registryOf(item.facts);
const rates = (view: number, cites = ["S:ASML.AS.ret1y"]) => ({
  instruments: [
    { symbol: "ASML.AS", view, confidence: 0.9, thesis: "Strong.", risks: "Dear.", cites },
  ],
});

describe("runResearch", () => {
  it("asks three times and clamps the middle view", async () => {
    const { ctx, prompts } = model([rates(9), rates(2), rates(2)]);
    const out = await runResearch(ctx, [item], registry);
    expect(prompts).toHaveLength(3);
    expect(out.get("ASML.AS")).toMatchObject({ view: 2, samples: 3, spread: 0 });
  });

  it("ignores an opinion that rests on no known fact", async () => {
    const { ctx } = model([rates(1, ["N5"]), rates(1, []), rates(1, ["S:ASML.AS.hype"])]);
    expect((await runResearch(ctx, [item], registry)).size).toBe(0);
  });

  it("goes on without an unusable answer, and stops when the model is down", async () => {
    const partial = model([new LlmBadAnswer("no"), rates(1), rates(1)]);
    const out = await runResearch(partial.ctx, [item], registry);
    expect(out.get("ASML.AS")).toMatchObject({ samples: 2 });
    const down = model([new Error("down"), new Error("down"), new Error("down")]);
    await expect(runResearch(down.ctx, [item], registry)).rejects.toThrow("down");
  });

  it("gives a cloud answer a deadline, and goes on without one that missed it", async () => {
    const late = new DOMException("The operation timed out.", "TimeoutError");
    const { ctx, signals } = model([late, rates(1), rates(1)]);
    const out = await runResearch(ctx, [item], registry);
    expect(out.get("ASML.AS")).toMatchObject({ samples: 2 });
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it("stops the model, local ones too, when the run is out of time", async () => {
    const run = new AbortController();
    const { ctx, handle, signals } = model([]);
    const local: LlmHandle = {
      ...handle,
      info: { provider: "ollama", model: "test-model", isLocal: true },
      generateStructured: async (call) => {
        signals.push(call.abortSignal);
        run.abort();
        throw call.abortSignal?.reason;
      },
    };
    const late = { ...ctx, resolve: async () => local, deadline: run.signal };
    await expect(runResearch(late, [item], registry)).rejects.toBeInstanceOf(OutOfTime);
    expect(signals.every((s) => s?.aborted)).toBe(true);
  });

  it("only lets an instrument rest on its own facts and headlines", async () => {
    const other = instrumentEvidence({ ...items.bond, kind: "core" as const });
    const news = headlineEvidence(
      ["N1", "N2"].map((id) => ({
        id,
        title: id,
        url: `https://x.example/${id}`,
        publisher: null,
        publishedAt: 0,
      })),
    );
    const all = registryOf(item.facts, other, news);
    const own = { ...item, headlines: [{ id: "N1", title: "N1", publisher: null, ageDays: 0 }] };
    const rated = async (cites: string[]) => {
      const { ctx } = model([rates(1, cites), rates(1, cites), rates(1, cites)]);
      return (await runResearch(ctx, [own], all)).get("ASML.AS")?.cites;
    };
    expect(other.map((e) => e.id)).toContain("S:BOND.XETRA.ret1y");
    expect(await rated(["S:BOND.XETRA.ret1y"])).toBeUndefined();
    expect(await rated(["N2"])).toBeUndefined();
    expect(await rated(["N1", "S:BOND.XETRA.ret1y"])).toEqual(["N1"]);
  });

  it("shows the broad fund a view is against, and lets the view cite it", async () => {
    const both = rates(1, ["S:ASML.AS.ret1y", "S:WRLD.XETRA.ret1y"]);
    const { ctx, prompts } = model([both, both, both]);
    const out = await runResearch(ctx, [item], registry);
    expect(prompts[0]).toContain("| versus WRLD.XETRA |");
    expect(prompts[0]).toMatch(/BROAD FUNDS.*\n- WRLD\.XETRA \| S:WRLD\.XETRA\.\* ret1m/);
    expect(out.get("ASML.AS")?.cites).toEqual(["S:ASML.AS.ret1y", "S:WRLD.XETRA.ret1y"]);
  });

  it("has no view, and asks for none, without the fund's returns to compare", async () => {
    const bare = { symbol: "WRLD.XETRA", facts: [] };
    for (const versus of [null, bare]) {
      const { ctx, prompts } = model([rates(2), rates(2), rates(2)]);
      expect((await runResearch(ctx, [{ ...item, versus }], registry)).size).toBe(0);
      expect(prompts).toEqual([]);
    }
  });

  it("takes personal details out of a headline", async () => {
    const { ctx, prompts } = model([rates(1), rates(1), rates(1)]);
    const title = "Write to alice@example.test about ASML";
    const headlines = [{ id: "N1", title, publisher: null, ageDays: 0 }];
    await runResearch(ctx, [{ ...item, headlines }], registry);
    expect(prompts[0]).toContain("Write to [EMAIL] about ASML");
    expect(prompts[0]).not.toContain("alice@");
  });

  it("asks once per question when the run has already cost a lot", async () => {
    const { ctx, prompts } = model([rates(1), rates(1)]);
    ctx.meter.record(
      "brief",
      (await ctx.resolve("invest-brief")).info,
    )({
      inputTokens: 0,
      outputTokens: 100_000,
    });
    const out = await runResearch(ctx, [item], registry);
    expect(prompts).toHaveLength(1);
    expect(out.get("ASML.AS")?.confidence).toBeCloseTo(0.3);
  });
});

describe("runBrief", () => {
  const market: Evidence[] = [{ id: "M:trend", text: "up" }];
  const reads = (regime: string) => ({
    regime,
    drivers: [{ text: `It looks ${regime}.`, cites: ["M:trend"] }],
    exposures: [],
  });
  const brief = async (...regimes: string[]) => {
    const { ctx, handle } = model([...regimes.map(reads), new LlmBadAnswer("no")]);
    const input = {
      market,
      assumptions: [],
      exposures: [],
      headlines: [],
      language: "es" as const,
    };
    return runBrief(ctx, handle, input, registryOf(market));
  };

  it("takes the statements from an answer with the middle reading", async () => {
    const b = await brief("stressed", "supportive", "mixed");
    expect(b).toMatchObject({ regime: "mixed", drivers: [{ text: "It looks mixed." }] });
  });

  it("drops a statement with a figure that its facts don't have", async () => {
    const vix: Evidence[] = [{ id: "M:vix", text: "VIX 17.3" }];
    const driver = (text: string) => ({ text, cites: ["M:vix"] });
    const answer = {
      regime: "mixed",
      drivers: [driver("El VIX está en 17,3."), driver("The VIX is at 40."), driver("It is calm.")],
      exposures: [],
    };
    const { ctx, handle } = model([answer, answer, answer]);
    const input = { market: vix, assumptions: [], exposures: [], headlines: [] };
    const b = await runBrief(ctx, handle, { ...input, language: "es" }, registryOf(vix));
    expect(b?.drivers.map((d) => d.text)).toEqual(["El VIX está en 17,3.", "It is calm."]);
  });

  it("takes no view on an exposure whose anchor has no returns, whatever the model says", async () => {
    const facts = instrumentEvidence(stock);
    const view = { view: 2, confidence: 0.9, reason: "Strong.", cites: ["S:ASML.AS.ret1y"] };
    const answer = { ...reads("mixed"), exposures: [{ exposure: "eq_us_tech", ...view }] };
    const ask = async (versus: typeof item.versus & object) => {
      const { ctx, handle } = model([answer, answer, answer]);
      const exposures = [{ exposure: "eq_us_tech", fund: "ASML.AS", facts, versus }];
      const input = { market, assumptions: [], exposures, headlines: [], language: "es" as const };
      return (await runBrief(ctx, handle, input, registryOf(market)))?.exposures.size;
    };
    expect(await ask(item.versus!)).toBe(1);
    expect(await ask({ symbol: "WRLD.XETRA", facts: [] })).toBe(0);
  });

  it("gives no reasons for a reading that no answer gave", async () => {
    expect(await brief("supportive", "stressed")).toMatchObject({ regime: "mixed", drivers: [] });
  });
});

describe("explain", () => {
  const plan: Evidence[] = [{ id: "R:moderate.cash", text: "3%" }];
  const headlines = Array.from({ length: 8 }, (_, i) => ({
    id: `N${i + 1}`,
    title: `Story ${i + 1}`,
    publisher: null,
    ageDays: 0,
  }));
  const request = {
    plan: { holdings: [{ symbol: "AAA.AS" }, { symbol: "BBB.AS" }] },
    registry: registryOf(
      headlineEvidence(
        headlines.map((h) => ({ ...h, url: `https://x.example/${h.id}`, publishedAt: 0 })),
      ),
    ),
    input: {
      tier: "moderate",
      spec: TIER_SPECS.moderate,
      language: "en",
      investor: [],
      holdings: [],
      previous: [],
      plan,
      rows: [],
      market: [],
      brief: null,
      headlines,
      known: [],
    },
  } as unknown as ExplainRequest;
  const says = (text: string, ...cites: string[]) => ({ text, cites });
  const answer = (holdings: Record<string, string>, summary: ReturnType<typeof says>[]) => ({
    holdings: Object.entries(holdings).map(([symbol, text]) => ({ symbol, claims: [says(text)] })),
    summary,
    continuity: [],
    proposals: [],
  });
  const text = (e: Explanation | null, symbol: string) => e?.holdings.get(symbol)?.[0]?.text;

  it("keeps the first answer's reasons that a partial repair leaves out", async () => {
    const { ctx, prompts } = model([
      answer({ "AAA.AS": "It spreads risk.", "BBB.AS": "It is steady." }, []),
      answer({ "BBB.AS": "It softens falls." }, [says("A calm mix.")]),
    ]);
    const e = await explain(ctx, request);
    expect(prompts).toHaveLength(2);
    expect(text(e.explanation, "AAA.AS")).toBe("It spreads risk.");
    expect(text(e.explanation, "BBB.AS")).toBe("It softens falls.");
    expect(e.explanation?.summary[0]?.text).toBe("A calm mix.");
    expect(e.issues).toEqual([]);
  });

  it("keeps the first answer when the model goes down during its repair", async () => {
    const { ctx } = model([answer({ "AAA.AS": "It spreads risk." }, []), new Error("down")]);
    const e = await explain(ctx, request);
    expect(text(e.explanation, "AAA.AS")).toBe("It spreads risk.");
    expect(e.outage).toBeInstanceOf(Error);
    expect(e.rewrite).toBeNull();
  });

  it("sends no repair or rewrite once the model may not be used", async () => {
    const whole = answer({ "AAA.AS": "Good.", "BBB.AS": "Good." }, [says("A calm mix.")]);
    const gone = new Error("another model");
    let allowed = 1;
    const only = (ctx: StageContext): StageContext => ({
      ...ctx,
      confirm: async () => {
        allowed -= 1;
        if (allowed < 0) throw gone;
      },
    });
    const first = model([whole, whole]);
    const e = await explain(only(first.ctx), request);
    await expect(e.rewrite?.([])).rejects.toBe(gone);
    expect(first.prompts).toHaveLength(1);

    allowed = 1;
    const partial = model([answer({ "AAA.AS": "Good." }, []), whole]);
    expect((await explain(only(partial.ctx), request)).outage).toBe(gone);
    expect(partial.prompts).toHaveLength(1);
  });

  it("doesn't let the shorter prompt's answer cite a headline it left out", async () => {
    const full = answer({ "AAA.AS": "Good.", "BBB.AS": "Good." }, [
      says("Orders rose 9%.", "N8"),
      says("Cash is 3%.", "R:moderate.cash"),
      says("Rates fell 1%.", "N6"),
    ]);
    const { ctx, prompts } = model([new LlmPromptTooLong(9, 1), full, full]);
    const e = await explain(ctx, request);
    expect(prompts[1]).not.toContain("Story 8");
    expect(e.explanation?.summary.map((c) => c.text)).toEqual(["Cash is 3%.", "Rates fell 1%."]);
  });
});

const claim = (text: string, ...cites: string[]) => ({
  text,
  cites: cites.map((id) => ({ id, text: id })),
});
const explanation = (world: string, summary = "A calm mix."): Explanation => ({
  holdings: new Map([["WRLD.XETRA", [claim(world)]]]),
  summary: [claim(summary)],
  continuity: [],
});
const verdicts = (...v: string[]) => ({
  checks: v.map((verdict, i) => ({ claim: `C${i + 1}`, verdict, problem: "Wrong direction." })),
});

describe("critique", () => {
  it("keeps everything when every claim is supported, in one call", async () => {
    const { ctx, prompts } = model([verdicts("supported", "supported")]);
    const c = await critique(ctx, explanation("It fell."), async () => null, []);
    expect(c).toMatchObject({ checked: 2, rejected: 0, dropped: 0, repaired: false });
    expect(prompts).toHaveLength(1);
  });

  it("has a rejected claim rewritten and checks only the new one", async () => {
    const { ctx, prompts } = model([verdicts("contradicted", "supported"), verdicts("supported")]);
    const c = await critique(ctx, explanation("It fell."), async () => explanation("It rose."), []);
    expect(c?.explanation.holdings.get("WRLD.XETRA")?.[0]?.text).toBe("It rose.");
    expect(c).toMatchObject({ rejected: 1, dropped: 0, repaired: true });
    expect(prompts[1]).toContain("It rose.");
    expect(prompts[1]).not.toContain("A calm mix.");
  });

  it("drops a claim repeated word for word, and one the critic skipped", async () => {
    const repeated = model([verdicts("unsupported", "supported")]);
    const c = await critique(
      repeated.ctx,
      explanation("It fell."),
      async () => explanation("It fell."),
      [],
    );
    expect(c?.explanation.holdings.size).toBe(0);
    expect(c?.dropped).toBe(1);
    const silent = model([verdicts("supported")]);
    const d = await critique(silent.ctx, explanation("It fell."), null, []);
    expect(d?.explanation.summary).toEqual([]);
  });

  it("keeps what passed next to a replacement, and counts what nothing replaced", async () => {
    const world = (...texts: string[]): Explanation => ({
      holdings: new Map([["WRLD.XETRA", texts.map((t) => claim(t))]]),
      summary: [],
      continuity: [],
    });
    const words = (e?: Explanation) => e?.holdings.get("WRLD.XETRA")?.map((c) => c.text);
    const first = verdicts("supported", "unsupported");
    // The rewrite brings only the replacement.
    const replaced = model([first, verdicts("supported")]);
    const c = await critique(replaced.ctx, world("A.", "B."), async () => world("C."), []);
    expect(words(c?.explanation)).toEqual(["A.", "C."]);
    expect(c).toMatchObject({ rejected: 1, dropped: 0 });
    // The rewrite leaves the rejected claim out.
    const left = await critique(model([first]).ctx, world("A.", "B."), async () => world("A."), []);
    expect(words(left?.explanation)).toEqual(["A."]);
    expect(left).toMatchObject({ rejected: 1, dropped: 1, repaired: true });
    // The replacement fails too: one claim is lost, not two.
    const failed = model([first, verdicts("unsupported")]);
    const d = await critique(failed.ctx, world("A.", "B."), async () => world("C."), []);
    expect(d).toMatchObject({ dropped: 1 });
  });

  it("doesn't confirm a claim checked twice with different answers, in any order", async () => {
    const says = (claim: string, verdict: string) => ({ claim, verdict, problem: "" });
    for (const pair of [
      ["supported", "contradicted"],
      ["contradicted", "supported"],
    ]) {
      const checks = [...pair.map((v) => says("C1", v)), says("c2", "supported")];
      const c = await critique(model([{ checks }]).ctx, explanation("It fell."), null, []);
      expect(c?.explanation.holdings.size).toBe(0);
      expect(c?.explanation.summary).toHaveLength(1);
    }
  });

  it("drops a sentence written twice when either copy is rejected", async () => {
    const twice = { ...explanation("It fell."), summary: [claim("Calm."), claim("Calm.")] };
    const { ctx } = model([verdicts("supported", "supported", "unsupported")]);
    const c = await critique(ctx, twice, null, []);
    expect(c?.explanation.summary).toEqual([]);
  });

  it("checks the same words again when they rest on other facts", async () => {
    const on = (...cites: string[]): Explanation => ({
      holdings: new Map(),
      summary: [claim("It rose 5%.", ...cites)],
      continuity: [],
    });
    // Rejected over one fact, corrected to another, and passed.
    const corrected = model([verdicts("unsupported"), verdicts("supported")]);
    const c = await critique(corrected.ctx, on("S:A.ret1m"), async () => on("S:A.ret1y"), []);
    expect(c?.explanation.summary[0]?.cites[0]?.id).toBe("S:A.ret1y");
    // The same words twice: only the one that passed stays.
    const twice = { ...on(), summary: [...on("S:A.ret1m").summary, ...on("S:A.ret1y").summary] };
    const d = await critique(model([verdicts("supported", "unsupported")]).ctx, twice, null, []);
    expect(d?.explanation.summary.map((x) => x.cites[0]?.id)).toEqual(["S:A.ret1m"]);
    // The order of the facts changes nothing.
    const order = model([verdicts("unsupported")]);
    const e = await critique(order.ctx, on("N1", "N2"), async () => on("N2", "N1"), []);
    expect(e?.dropped).toBe(1);
    expect(order.prompts).toHaveLength(1);
  });

  it("never shows a rejected claim when the model goes down during the rewrite", async () => {
    const { ctx } = model([verdicts("contradicted", "supported")]);
    const c = await critique(
      ctx,
      explanation("It fell."),
      async () => {
        throw new Error("down");
      },
      [],
    );
    expect(c?.outage).toBeInstanceOf(Error);
    expect(c?.explanation.holdings.size).toBe(0);
    expect(c?.explanation.summary).toHaveLength(1);
  });

  it("has no say when its own answer is unusable", async () => {
    const { ctx } = model([new LlmBadAnswer("no")]);
    expect(await critique(ctx, explanation("It fell."), null, [])).toBeNull();
  });
});
