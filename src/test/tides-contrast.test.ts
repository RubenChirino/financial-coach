import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WCAG AA for the Tides tokens: every text and status colour must reach
 * 4.5:1 on every glass level, over the brightest point of every hub's tide,
 * in both themes. The tide is composited the way AmbientBackdrop draws it:
 * the base colour, the tide colour on top, and the drifting blob (the tide
 * colour at half its alpha) on top of that.
 */

type Rgba = [number, number, number, number];

const css = readFileSync(join(process.cwd(), "src/styles/tides/tokens.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** Every `selector { --name: value; }` block, keyed by its normalised selector. */
const blocks = new Map<string, Map<string, string>>();
for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
  const selector = (m[1] ?? "").replace(/\s+/g, " ").trim();
  const vars = new Map<string, string>();
  for (const v of (m[2] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars.set(v[1] ?? "", (v[2] ?? "").trim());
  }
  blocks.set(selector, vars);
}

function parseColor(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = Number.parseInt(hex[1] ?? "", 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (rgba) {
    const [r = 0, g = 0, b = 0, a = 1] = (rgba[1] ?? "").split(",").map((p) => Number(p.trim()));
    return [r, g, b, a];
  }
  throw new Error(`Not a plain colour: ${value}`);
}

/** Paint `top` over an opaque `bottom`. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [
    top[0] * a + bottom[0] * (1 - a),
    top[1] * a + bottom[1] * (1 - a),
    top[2] * a + bottom[2] * (1 - a),
    1,
  ];
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const THEMES = {
  dark: { base: ":root, .dark", hub: (h: string) => `[data-hub="${h}"]` },
  light: {
    base: ".light",
    hub: (h: string) => `.light[data-hub="${h}"], .light [data-hub="${h}"]`,
  },
} as const;
const HUBS = ["neutral", "home", "money", "plan", "invest", "coach"] as const;
const GLASS = ["--glass-1", "--glass-2", "--glass-3"] as const;
const TEXT = ["--ink-1", "--ink-2", "--ink-3", "--gain", "--loss", "--brand", "--warn"] as const;

function tokensFor(theme: keyof typeof THEMES, hub: (typeof HUBS)[number]) {
  const base = blocks.get(THEMES[theme].base);
  if (!base) throw new Error(`No ${theme} block in tokens.css`);
  const merged = new Map(base);
  if (hub !== "neutral") {
    const hubVars = blocks.get(THEMES[theme].hub(hub));
    if (!hubVars) throw new Error(`No ${theme} block for hub ${hub}`);
    for (const [k, v] of hubVars) merged.set(k, v);
  }
  return (name: string): Rgba => {
    const v = merged.get(name);
    if (!v) throw new Error(`${theme}/${hub} has no ${name}`);
    return parseColor(v);
  };
}

/** The brightest backdrop point for one tide colour. */
function tidePeak(token: (n: string) => Rgba, tideVar: string): Rgba {
  const tide = token(tideVar);
  const blob: Rgba = [tide[0], tide[1], tide[2], tide[3] / 2];
  return over(blob, over(tide, token("--tide-3")));
}

describe("Tides tokens meet WCAG AA", () => {
  for (const theme of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
    for (const hub of HUBS) {
      it(`text on glass over the ${hub} tide (${theme})`, () => {
        const token = tokensFor(theme, hub);
        const failures: string[] = [];
        for (const tideVar of ["--tide-1", "--tide-2"]) {
          const backdrop = tidePeak(token, tideVar);
          for (const glass of GLASS) {
            const bg = over(token(glass), backdrop);
            for (const text of TEXT) {
              const ratio = contrast(over(token(text), bg), bg);
              if (ratio < 4.5) failures.push(`${text} on ${glass}/${tideVar}: ${ratio.toFixed(2)}`);
            }
          }
        }
        expect(failures).toEqual([]);
      });
    }

    it(`button text on the brand colour (${theme})`, () => {
      const token = tokensFor(theme, "neutral");
      expect(contrast(token("--brand-ink"), token("--brand"))).toBeGreaterThanOrEqual(4.5);
    });

    it(`text in sheets over the base (${theme})`, () => {
      const token = tokensFor(theme, "neutral");
      const bg = over(token("--glass-sheet"), token("--abyss"));
      for (const text of TEXT) {
        expect(contrast(over(token(text), bg), bg), text).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
