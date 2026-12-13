import { describe, expect, it } from "vitest";
import { LlmBadAnswer, type LlmHandle } from "@/lib/llm/gateway";
import { universe } from "@/test/invest-fixtures";
import type { Explanation } from "./claims";
import { instrumentEvidence, registryOf } from "./evidence";
import { critique, runResearch, type StageContext, usageMeter } from "./stages";

type Answer = unknown | Error;

/** A model that answers from a list, in order; records the prompts. */
function model(answers: Answer[], used = { inputTokens: 1_000, outputTokens: 1_000 }) {
  const prompts: string[] = [];
  const handle: LlmHandle = {
    info: { provider: "anthropic", model: "claude-opus-5-5", isLocal: false },
    generateText: async () => "",
    generateStructured: async <T>(call: {
      prompt: string;
      onUsage?: (u: { inputTokens: number; outputTokens: number }) => void;
    }) => {
      prompts.push(call.prompt);
      call.onUsage?.(used);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next as T;
    },
    streamText: () => {
      throw new Error("not used");
    },
  };
  const ctx: StageContext = { meter: usageMeter(), numCtx: 16_384, resolve: async () => handle };
  return { ctx, prompts };
}

const { items } = universe();
const stock = { ...items.asml, kind: "stock" as const };
const item = {
  candidate: stock,
  facts: instrumentEvidence(stock),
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

const claim = (text: string) => ({ text, cites: [] });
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
