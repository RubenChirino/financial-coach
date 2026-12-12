import { describe, expect, it } from "vitest";
import { prefsScriptSource, scriptLiteral } from "./script";

interface Env {
  stored?: Record<string, string>;
  media?: string[];
  blur?: boolean;
}

interface Run {
  attrs: Record<string, string>;
  /** Flip an OS media query and fire its change listeners, like a browser. */
  setMedia: (query: string, matches: boolean) => void;
  stored: Record<string, string>;
  apply: () => void;
}

/** Run the inline script against a fake browser. */
function start({ stored = {}, media = [], blur = true }: Env): Run {
  const attrs: Record<string, string> = {};
  const active = new Set(media);
  const listeners = new Map<string, (() => void)[]>();
  const window: Record<string, unknown> = {
    localStorage: { getItem: (key: string) => stored[key] ?? null },
    matchMedia: (q: string) => ({
      get matches() {
        return active.has(q);
      },
      addEventListener: (_type: string, fn: () => void) => {
        listeners.set(q, [...(listeners.get(q) ?? []), fn]);
      },
    }),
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
  return {
    attrs,
    stored,
    apply: window.__fcApplyPrefs as () => void,
    setMedia(query, matches) {
      if (matches) active.add(query);
      else active.delete(query);
      for (const fn of listeners.get(query) ?? []) fn();
    },
  };
}

function run(env: Env): Record<string, string> {
  return start(env).attrs;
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

  it("still follows the OS when storage can't be read", () => {
    const attrs: Record<string, string> = {};
    const document = {
      documentElement: {
        setAttribute: (name: string, value: string) => {
          attrs[name] = value;
        },
      },
    };
    const window = {
      localStorage: {
        getItem: () => {
          throw new Error("denied");
        },
      },
      matchMedia: (q: string) => ({ matches: q.includes("reduced-motion"), addEventListener() {} }),
      CSS: { supports: () => true },
    };
    new Function("window", "document", "CSS", prefsScriptSource())(window, document, window.CSS);
    expect(attrs).toEqual({
      "data-privacy": "off",
      "data-motion": "reduce",
      "data-transparency": "full",
    });
  });

  it("writes values so they can't close the script tag", () => {
    expect(scriptLiteral({ k: "</script><script>x" })).toBe(
      '{"k":"\\u003c\\u002fscript\\u003e\\u003cscript\\u003ex"}',
    );
    expect(prefsScriptSource()).not.toMatch(/<\/?script/i);
  });

  it("follows the OS when it changes and no choice is saved", () => {
    const page = start({});
    page.setMedia("(prefers-reduced-motion: reduce)", true);
    page.setMedia("(prefers-reduced-transparency: reduce)", true);
    expect(page.attrs["data-motion"]).toBe("reduce");
    expect(page.attrs["data-transparency"]).toBe("reduce");
    page.setMedia("(prefers-reduced-motion: reduce)", false);
    expect(page.attrs["data-motion"]).toBe("full");
  });

  it("keeps a saved choice when the OS changes", () => {
    const page = start({ stored: { fc_motion: "full", fc_transparency: "full" } });
    page.setMedia("(prefers-reduced-motion: reduce)", true);
    page.setMedia("(prefers-reduced-transparency: reduce)", true);
    expect(page.attrs["data-motion"]).toBe("full");
    expect(page.attrs["data-transparency"]).toBe("full");
  });

  it("re-applies a newly saved choice through window.__fcApplyPrefs", () => {
    const page = start({});
    page.stored.fc_motion = "reduce";
    page.apply();
    expect(page.attrs["data-motion"]).toBe("reduce");
  });
});
