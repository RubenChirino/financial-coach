/**
 * The end of the capture job: gathers what it found into one folder for the
 * report job (visual-result.mjs). Runs without any token.
 *
 *   node scripts/ci/visual-collect.mjs <folder> no-ui          no UI files changed
 *   node scripts/ci/visual-collect.mjs <folder> base-build     the base did not build
 *   node scripts/ci/visual-collect.mjs <folder> base-photos    its pages could not be photographed
 *   node scripts/ci/visual-collect.mjs <folder> branch-photos  nor this branch's
 *   node scripts/ci/visual-collect.mjs <folder> compared <playwright-report.json>
 *
 * Needs BASE_SHA.
 */

import { readFileSync } from "node:fs";
import { classify } from "./visual.mjs";
import { writeResult } from "./visual-result.mjs";

const [dir, outcome, report] = process.argv.slice(2);
if (!dir || !outcome) throw new Error("Give the folder and the outcome.");

const found =
  outcome === "compared" ? classify(JSON.parse(readFileSync(report ?? "", "utf8"))) : null;
writeResult(dir, {
  outcome: /** @type {import("./visual-result.mjs").Outcome} */ (outcome),
  base: process.env.BASE_SHA ?? "",
  found,
});
console.info(`[visual] ${outcome}${found ? `: ${found.total} screens` : ""}`);
