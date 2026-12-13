import { describe, expect, it } from "vitest";
import { parseBrief, parseChange } from "./last-run";

describe("parseBrief", () => {
  const headline = (url: string) => ({
    id: "N1",
    text: "Rates held",
    source: { id: "N1", title: "Rates held", url, publisher: "Example", publishedAt: 5 },
  });
  const brief = (over: object) => ({
    regime: "mixed",
    drivers: [{ text: "Rates are steady.", cites: ["N1", "M:vix"] }],
    sources: [
      headline("https://news.example.com/a"),
      { id: "M:vix", text: "VIX 17.3", value: { value: 17.3, format: "number" } },
    ],
    ...over,
  });

  it("puts each statement next to what it rests on", () => {
    expect(parseBrief(brief({}))).toEqual({
      regime: "mixed",
      drivers: [
        {
          text: "Rates are steady.",
          sources: [
            {
              kind: "headline",
              id: "N1",
              title: "Rates held",
              url: "https://news.example.com/a",
              publisher: "Example",
              publishedAt: 5,
            },
            { kind: "market", id: "M:vix", key: "vix", value: { value: 17.3, format: "number" } },
          ],
        },
      ],
    });
  });

  it("reads statistics, scores and assumptions by what they are about", () => {
    const b = parseBrief(
      brief({
        drivers: [
          { text: "x", cites: ["S:AAA.ret1y", "Q:AAA", "a:cash", "A:nope", "S:AAA.magic"] },
        ],
        sources: [
          { id: "S:AAA.ret1y", text: "", symbol: "AAA", stat: { key: "ret1y", value: 0.1 } },
          { id: "S:AAA.magic", text: "", symbol: "AAA", stat: { key: "magic", value: 0.1 } },
          { id: "Q:AAA", text: "", symbol: "AAA" },
          { id: "A:cash", text: "" },
          { id: "A:nope", text: "" },
        ],
      }),
    );
    expect(b?.drivers[0]?.sources).toEqual([
      { kind: "stat", id: "S:AAA.ret1y", symbol: "AAA", stat: { key: "ret1y", value: 0.1 } },
      { kind: "score", id: "Q:AAA", symbol: "AAA" },
      { kind: "assumption", id: "A:cash", sleeve: "cash" },
    ]);
  });

  it("links to https only, and drops a statement left without a source", () => {
    const only = { drivers: [{ text: "x", cites: ["N1"] }] };
    for (const url of ["javascript:alert(1)", "http://news.example.com/a", ""]) {
      expect(parseBrief(brief({ ...only, sources: [headline(url)] }))).toBeNull();
    }
  });

  it("shows a repeated statement once", () => {
    const twice = [1, 2].map(() => ({ text: "Calm.", cites: ["M:vix"] }));
    expect(parseBrief(brief({ drivers: twice }))?.drivers).toHaveLength(1);
  });

  it("is null for runs without a brief, before its sources were kept, and for odd values", () => {
    expect(parseBrief(null)).toBeNull();
    expect(parseBrief(brief({ sources: undefined }))).toBeNull();
    expect(parseBrief(brief({ regime: "booming" }))).toBeNull();
    expect(parseBrief(brief({ drivers: [null, "x", { text: 3 }] }))).toBeNull();
  });
});

describe("parseChange", () => {
  it("lists the weights that moved, largest first", () => {
    expect(
      parseChange({
        decision: "replace",
        reason: "sleeve_moved",
        changes: [
          ["AAA", 1_000, 900],
          ["CASH", 0, 600],
          ["BBB", 500, 0],
          ["CCC", 100, 100],
          ["DDD", "x", 3],
          null,
        ],
      }),
    ).toEqual({
      decision: "replace",
      reason: "sleeve_moved",
      worth: null,
      lines: [
        { symbol: "CASH", beforeBps: 0, afterBps: 600 },
        { symbol: "BBB", beforeBps: 500, afterBps: 0 },
        { symbol: "AAA", beforeBps: 1_000, afterBps: 900 },
      ],
    });
  });

  it("says when a change didn't pay for itself", () => {
    expect(
      parseChange({
        decision: "keep",
        reason: null,
        changes: [],
        worth: { gainBps: 4, costBps: 9 },
      }),
    ).toMatchObject({ decision: "keep", worth: { gainBps: 4, costBps: 9 }, lines: [] });
  });

  it("knows less about older runs, and nothing without a decision", () => {
    expect(parseChange({ decision: "keep" })).toEqual({
      decision: "keep",
      reason: null,
      worth: null,
      lines: null,
    });
    expect(parseChange({ decision: "maybe" })).toBeNull();
    expect(parseChange(null)).toBeNull();
  });
});
