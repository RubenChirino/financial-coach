import { describe, expect, it } from "vitest";
import { blend, consensus, median, type Opinion } from "./opinions";

const opinion = (view: number, confidence = 0.6, text = `view ${view}`): Opinion => ({
  view,
  confidence,
  text,
  risks: "",
  cites: ["S:X.ret1y"],
});

describe("consensus", () => {
  it("keeps the confidence of answers that agree", () => {
    const c = consensus([opinion(1), opinion(1), opinion(1)]);
    expect(c).toMatchObject({ view: 1, samples: 3, spread: 0 });
    expect(c?.confidence).toBeCloseTo(0.6);
  });

  it("takes the middle view and its words, and trusts a spread less", () => {
    const c = consensus([opinion(2), opinion(0.5), opinion(1)]);
    expect(c).toMatchObject({ view: 1, text: "view 1", spread: 1.5 });
    expect(c?.confidence).toBeCloseTo(0.6 * 0.25);
  });

  it("has no confidence when the answers contradict each other", () => {
    expect(consensus([opinion(-1), opinion(1), opinion(1)])?.confidence).toBe(0);
  });

  it("counts a missing answer against it, and has no opinion without any", () => {
    expect(consensus([opinion(1)])?.confidence).toBeCloseTo(0.2);
    expect(consensus([])).toBeNull();
  });

  it("finds the middle of even and odd counts", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2])).toBe(1.5);
  });
});

describe("blend", () => {
  it("weighs two ratings by confidence without adding certainty", () => {
    const both = blend({ view: 1, confidence: 0.6 }, { view: -1, confidence: 0.2 });
    expect(both?.view).toBeCloseTo(0.5);
    expect(both?.confidence).toBeCloseTo(0.4);
    expect(blend(null, { view: 1, confidence: 0.2 })).toEqual({ view: 1, confidence: 0.2 });
    expect(blend({ view: 1, confidence: 0 }, { view: 1, confidence: 0 })).toBeNull();
  });
});
