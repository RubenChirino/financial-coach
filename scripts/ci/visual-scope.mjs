/**
 * Whether a branch changed anything that can alter what a page looks like:
 * exits 0 (and lists those files) when it did, 1 when it did not.
 *
 *   node scripts/ci/visual-scope.mjs <base sha>
 */

import { execFileSync } from "node:child_process";
import { visualChanges } from "./visual.mjs";

const base = process.argv[2];
if (!base) throw new Error("Give the base commit to compare with.");

const changed = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);
const visual = visualChanges(changed);

if (visual.length === 0) {
  console.info("[visual] No UI files changed.");
  process.exit(1);
}
console.info(`[visual] ${visual.length} UI file(s) changed, e.g. ${visual.slice(0, 5).join(", ")}`);
