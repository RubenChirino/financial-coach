import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard for the Tides design system: none of the old styling patterns may
 * come back into `src` (outside `src/styles`, where the tokens live). Every
 * count was ratcheted down screen by screen and is now 0.
 *
 * Use Tides utilities instead: `text-ink-2`, `bg-glass-1`, `border-stroke`,
 * `text-gain` / `text-loss`, `glass`, `surface-group`, `rounded-card`…
 */
const BASELINE: Record<string, number> = {
  "old text-colour variables (var(--text-…))": 0,
  "arbitrary colour classes ([color:var(--…)])": 0,
  "old .coin-card class": 0,
  "hex colours in components": 0,
  "arbitrary font sizes (text-[Npx])": 0,
  "raw Tailwind greens and reds (emerald / rose / red)": 0,
};

const PATTERNS: Record<string, RegExp> = {
  "old text-colour variables (var(--text-…))": /var\(--text-/g,
  "arbitrary colour classes ([color:var(--…)])": /\[color:var\(--/g,
  "old .coin-card class": /\bcoin-card\b/g,
  // Not after a letter or digit: alert keys like `exit:12#345` aren't colours.
  // After `_` it is one (`border-[1px_solid_#fff]`), so not `\w`.
  "hex colours in components":
    /(?<![0-9A-Za-z])#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?\b/g,
  "arbitrary font sizes (text-[Npx])": /\btext-\[\d/g,
  "raw Tailwind greens and reds (emerald / rose / red)": /\b(?:emerald|rose|red)-\d{2,3}\b/g,
};

const SRC = join(process.cwd(), "src");

/**
 * Files that can't read CSS variables, so a hex colour is the only way:
 * email HTML, images drawn by `next/og`, the browser's theme colour, stored
 * category colours, third-party sign-in buttons in their brands' colours,
 * and a canvas fill.
 */
const HEX_ALLOWED = new Set([
  "src/app/layout.tsx",
  "src/app/opengraph-image.tsx",
  "src/app/lock/oauth-signin.tsx",
  "src/app/(app)/investments/invoice-upload.tsx",
  "src/components/brand/mark-geometry.ts",
  "src/db/seed-categories.ts",
  "src/lib/digest/deliver.ts",
]);
const HEX = "hex colours in components";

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
  // Forward slashes on every platform, as HEX_ALLOWED writes them.
  path: relative(process.cwd(), path).replaceAll(sep, "/"),
  text: readFileSync(path, "utf8"),
}));

describe("Tides migration ratchet", () => {
  it("counts a hex after a Tailwind underscore, not inside an alert key", () => {
    const hex = PATTERNS[HEX]!;
    expect("border-[1px_solid_#fff]".match(hex)).toEqual(["#fff"]);
    expect("exit:12#345".match(hex)).toBeNull();
  });

  for (const [label, pattern] of Object.entries(PATTERNS)) {
    it(label, () => {
      const count = files
        .filter((f) => label !== HEX || !HEX_ALLOWED.has(f.path))
        .reduce((n, f) => n + (f.text.match(pattern)?.length ?? 0), 0);
      const baseline = BASELINE[label] ?? 0;
      expect(count, `${label}: new uses added; use Tides utilities instead`).toBeLessThanOrEqual(
        baseline,
      );
      expect(count, `${label}: fewer uses left; lower its baseline to ${count}`).toBe(baseline);
    });
  }
});
