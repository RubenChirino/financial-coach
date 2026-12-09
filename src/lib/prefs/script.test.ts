import { describe, expect, it } from "vitest";
import { prefsScriptSource } from "./script";

interface Env {
  stored?: Record<string, string>;
  media?: string[];
  blur?: boolean;
}

/** Run the inline script against a fake browser and return the attributes it set. */
function run({ stored = {}, media = [], blur = true }: Env): Record<string, string> {
  const attrs: Record<string, string> = {};
  const window = {
    localStorage: { getItem: (key: string) => stored[key] ?? null },
    matchMedia: (q: string) => ({ matches: media.includes(q) }),
    CSS: { supports: () => blur },
  };
  const document = {
    documentElement: {
      setAttribute: (name: string, value: string) => {
        attrs[name] = value;
      },
    },
  };
  new Function("window", "document", "CSS", prefsScriptSource())(window, document, window.CSS);
  return attrs;
}

describe("prefs script", () => {
  it("defaults to amounts shown, full motion and full transparency", () => {
    expect(run({})).toEqual({
      "data-privacy": "off",
      "data-motion": "full",
      "data-transparency": "full",
    });
  });

  it("hides amounts when the privacy toggle was on", () => {
    expect(run({ stored: { coin_privacy: "1" } })["data-privacy"]).toBe("on");
  });

  it("follows the OS for motion and transparency unless the user chose", () => {
    const os = ["(prefers-reduced-motion: reduce)", "(prefers-reduced-transparency: reduce)"];
    expect(run({ media: os })).toMatchObject({
      "data-motion": "reduce",
      "data-transparency": "reduce",
    });
    expect(
      run({ media: os, stored: { fc_motion: "full", fc_transparency: "full" } }),
    ).toMatchObject({ "data-motion": "full", "data-transparency": "full" });
    expect(run({ stored: { fc_motion: "reduce" } })["data-motion"]).toBe("reduce");
  });

  it("uses solid surfaces when the browser can't blur", () => {
    expect(run({ blur: false })["data-transparency"]).toBe("reduce");
  });

  it("never throws when storage is unavailable", () => {
    const document = { documentElement: { setAttribute: () => {} } };
    const window = {
      get localStorage(): never {
        throw new Error("denied");
      },
    };
    expect(() =>
      new Function("window", "document", prefsScriptSource())(window, document),
    ).not.toThrow();
  });
});
