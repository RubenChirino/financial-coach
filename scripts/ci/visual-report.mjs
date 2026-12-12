/**
 * The visual review's report: puts the BEFORE, AFTER and DIFF of every screen
 * a PR changed into its description, and into the job's summary.
 *
 *   node scripts/ci/visual-report.mjs <folder>   what the capture job found
 *
 * It runs in a job of its own, because it holds a token that can write to the
 * repository: the PR's app and its dependencies run in the capture job, on
 * another machine, and only a folder of checked images gets here
 * (visual-result.mjs). Nothing is installed in this job either.
 *
 * The images are kept in this repository, on an orphan branch of their own
 * (`ci-screenshots`, one folder per PR and comparison), and linked from the
 * description. The repository is public, and so are they: they show only the
 * fictional showcase data. `visual-cleanup.yml` deletes a PR's folder when the
 * PR closes.
 *
 * Needs GH_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, PR_TARGET and HEAD_SHA.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SECTION_START, visualSection, withSection } from "./visual.mjs";
import { readResult } from "./visual-result.mjs";
import { publishScreenshots } from "./visual-upload.mjs";

const BRANCH = "ci-screenshots";

const token = process.env.GH_TOKEN ?? "";
const repo = process.env.GITHUB_REPOSITORY ?? "";
const pullNumber = process.env.PR_NUMBER ?? "";
const target = process.env.PR_TARGET ?? "main";
const sha = process.env.HEAD_SHA ?? "";
const dir = process.argv[2] ?? "";

if (!token || !repo || !pullNumber || !sha || !dir) {
  throw new Error("Give the folder, and set GH_TOKEN, GITHUB_REPOSITORY, PR_NUMBER and HEAD_SHA.");
}

/** Why there is nothing to compare, for each way the capture can break. */
const REASONS = {
  "base-build": `the base (${target}) did not build`,
  "base-photos": "the base's pages could not be photographed",
  "branch-photos": "this branch's pages could not be photographed",
};

/** @param {string} method @param {string} path @param {unknown} [body] */
async function api(method, path, body) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

/**
 * The PR as it is now. Ends the job when this run is no longer about it: a
 * newer push has its own run, whose result an old one must not replace, and a
 * closed PR needs no screenshots.
 */
async function currentPull() {
  const pull = await api("GET", `pulls/${pullNumber}`);
  if (pull.state !== "open" || pull.head.sha !== sha) {
    console.info(`[visual] #${pullNumber} is closed or has moved on from ${sha}: not reported.`);
    process.exit(0);
  }
  return pull;
}

/**
 * Rewrites the description's visual section, reading the body right before
 * writing so an edit made meanwhile is kept.
 *
 * @param {string} section
 * @param {{ onlyIfPresent?: boolean }} [options]
 */
async function updateDescription(section, { onlyIfPresent = false } = {}) {
  const body = String((await currentPull()).body ?? "");
  if (onlyIfPresent && !body.includes(SECTION_START)) return;
  await api("PATCH", `pulls/${pullNumber}`, { body: withSection(body, section) });
}

/** @param {string} markdown */
function summary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

/** git, authenticated with GH_TOKEN for this call only. @param {string[]} command */
function git(...command) {
  const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
  return execFileSync(
    "git",
    ["-c", `http.https://github.com/.extraheader=AUTHORIZATION: basic ${auth}`, ...command],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  ).trim();
}

/* ==== The three ways a run ends ==== */

// No folder: the capture job stopped before it had anything to hand over.
const result = existsSync(join(dir, "result.json")) ? readResult(dir) : null;

if (result?.outcome === "no-ui") {
  // A section from an earlier push would now be out of date.
  await updateDescription("## Visual review\n\nNo UI files changed in the latest push.", {
    onlyIfPresent: true,
  });
  summary("No UI files changed: nothing to photograph.");
  process.exit(0);
}

const found = result?.found ?? null;
const base = (result?.base ?? "").slice(0, 7);
const head = sha.slice(0, 7);

if (!result || !found) {
  const reason =
    result && result.outcome in REASONS
      ? REASONS[/** @type {keyof typeof REASONS} */ (result.outcome)]
      : "the job that takes them stopped";
  const section = visualSection({
    found: null,
    reason: `${reason}; see the visual job's log`,
    url: (name) => name,
    base,
    head,
    target,
  });
  await updateDescription(section);
  summary(section);
  // The pages could not be compared: that is a broken job, not a pass.
  process.exit(1);
}

// Both commits: the same head compared with another base (its target moved on)
// gets images of its own, and never replaces those a description still shows.
const folder = `pr-${pullNumber}/${head}-${base}`;
const images = [...found.changed, ...found.added].flatMap((screen) =>
  [screen.expected, screen.actual, screen.diff].filter((name) => name !== undefined),
);
if (images.length > 0) {
  // Before anything is made public, not only before the description is written.
  await currentPull();
  publishScreenshots({
    git,
    remote: `https://github.com/${repo}.git`,
    branch: BRANCH,
    folder,
    files: new Map(images.map((name) => [join(dir, name), name])),
    message: `Screenshots for #${pullNumber} at ${head}`,
  });
}

const section = visualSection({
  found,
  url: (name) => `https://github.com/${repo}/blob/${BRANCH}/${folder}/${name}?raw=true`,
  base,
  head,
  target,
});
await updateDescription(section);
summary(section);

console.info(
  `[visual] ${found.changed.length} changed, ${found.added.length} new, ${found.broken.length} not photographed, of ${found.total}.`,
);
// Changes are the answer; only screens that could not be photographed fail the job.
if (found.broken.length > 0) process.exit(1);
