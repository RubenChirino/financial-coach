import { readFileSync } from "node:fs";
import path from "node:path";

/*
 * Reads the app's design tokens from their one source, so the palette page
 * prints the real values, and measures contrast the way
 * src/test/tides-contrast.test.ts does.
 */
export const THEMES = ["dark", "light"] as const;
export type Theme = (typeof THEMES)[number];
export const TIDES = ["neutral", "home", "money", "plan", "invest", "coach"] as const;
export type Tide = (typeof TIDES)[number];

const css = readFileSync(path.join(process.cwd(), "src/styles/tides/tokens.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

const blocks = new Map<string, Record<string, string>>();
for (const [, selector = "", body = ""] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
  const vars: Record<string, string> = {};
  for (const [, name = "", value = ""] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars[name] = value.trim();
  }
  blocks.set(selector.replace(/\s+/g, " ").trim(), vars);
}

function block(selector: string): Record<string, string> {
  const vars = blocks.get(selector);
  if (!vars) throw new Error(`tokens.css has no "${selector}" block`);
  return vars;
}

/** Every token in one theme, on one hub's tide. */
export function tokens(theme: Theme, tide: Tide = "neutral"): Record<string, string> {
  const base = block(theme === "dark" ? ":root, .dark" : ".light");
  if (tide === "neutral") return base;
  const hub = `[data-hub="${tide}"]`;
  return { ...base, ...block(theme === "dark" ? hub : `.light${hub}, .light ${hub}`) };
}

export function token(name: string, theme: Theme, tide?: Tide): string {
  const value = tokens(theme, tide)[name];
  if (!value) throw new Error(`tokens.css has no ${name} (${theme})`);
  return value;
}

type Rgba = readonly [number, number, number, number];

function parse(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = Number.parseInt(hex[1] ?? "", 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const [r = 0, g = 0, b = 0, a = 1] = (/\(([^)]+)\)/.exec(value)?.[1] ?? "")
    .split(",")
    .map(Number);
  return [r, g, b, a];
}

const over = (top: Rgba, under: Rgba): Rgba => {
  const mix = (i: 0 | 1 | 2) => top[i] * top[3] + under[i] * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
};

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a: Rgba, b: Rgba): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The lowest contrast a text colour has on any glass, over any hub's tide. */
export function worstContrast(name: string, theme: Theme): number {
  let worst = Number.POSITIVE_INFINITY;
  for (const tide of TIDES) {
    const t = (n: string) => parse(token(n, theme, tide));
    for (const wave of ["--tide-1", "--tide-2"]) {
      const c = t(wave);
      const backdrop = over([c[0], c[1], c[2], c[3] / 2], over(c, t("--tide-3")));
      for (const glass of ["--glass-1", "--glass-2", "--glass-3"]) {
        const bg = over(t(glass), backdrop);
        worst = Math.min(worst, ratio(over(t(name), bg), bg));
      }
    }
  }
  return worst;
}
