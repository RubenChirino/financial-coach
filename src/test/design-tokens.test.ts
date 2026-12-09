import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Ratchet for the move to the Tides design system.
 *
 * Counts the old styling patterns left in `src` (outside `src/styles`, where
 * the temporary alias layer lives). A count may only go down: a PR that adds
 * one fails, and a PR that removes some must lower the baseline here, so the
 * gain is locked in. The cleanup PR takes every baseline to 0 and deletes
 * `src/styles/legacy.css`.
 *
 * Use Tides utilities instead: `text-ink-2`, `bg-glass-1`, `border-stroke`,
 * `text-gain` / `text-loss`, `glass`, `surface-group`, `rounded-card`…
 */
const BASELINE: Record<string, number> = {
  "old text-colour variables (var(--text-…))": 493,
  "arbitrary colour classes ([color:var(--…)])": 1054,
  "old .coin-card class": 70,
  "hex colours in components": 119,
  "arbitrary font sizes (text-[Npx])": 656,
  "raw Tailwind greens and reds (emerald / rose / red)": 151,
};

const PATTERNS: Record<string, RegExp> = {
  "old text-colour variables (var(--text-…))": /var\(--text-/g,
  "arbitrary colour classes ([color:var(--…)])": /\[color:var\(--/g,
  "old .coin-card class": /\bcoin-card\b/g,
  "hex colours in components": /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?\b/g,
  "arbitrary font sizes (text-[Npx])": /\btext-\[\d/g,
  "raw Tailwind greens and reds (emerald / rose / red)": /\b(?:emerald|rose|red)-\d{2,3}\b/g,
};

const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (path === join(SRC, "styles") || path === join(SRC, "test")) continue;
      out.push(...sourceFiles(path));
    } else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

const files = sourceFiles(SRC).map((path) => ({
  path: relative(process.cwd(), path),
  text: readFileSync(path, "utf8"),
}));

describe("Tides migration ratchet", () => {
  for (const [label, pattern] of Object.entries(PATTERNS)) {
    it(label, () => {
      const count = files.reduce((n, f) => n + (f.text.match(pattern)?.length ?? 0), 0);
      const baseline = BASELINE[label] ?? 0;
      expect(count, `${label}: new uses added; use Tides utilities instead`).toBeLessThanOrEqual(
        baseline,
      );
      expect(count, `${label}: fewer uses left; lower its baseline to ${count}`).toBe(baseline);
    });
  }
});
