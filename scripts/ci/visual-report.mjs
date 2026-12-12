/**
 * The visual review's report: puts the BEFORE, AFTER and DIFF of every screen
 * a PR changed into its description, and into the job's summary.
 *
 *   node scripts/ci/visual-report.mjs --no-ui-changes        nothing to compare
 *   node scripts/ci/visual-report.mjs --failed="<reason>"    the capture broke
 *   node scripts/ci/visual-report.mjs <playwright-report.json>
 *
 * The images are kept in this repository, on an orphan branch of their own
 * (`ci-screenshots`, one folder per PR and commit), and linked from the
 * description. The repository is public, and so are they: they show only the
 * fictional showcase data. `visual-cleanup.yml` deletes a PR's folder when the
 * PR closes.
 *
 * Needs GH_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, PR_TARGET, HEAD_SHA and
 * BASE_SHA. It pushes with GH_TOKEN itself: the checkout keeps no credentials,
 * so the code built and run earlier in the job never had them.
 */

import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  classify,
  SCREENSHOTS_VERCEL_CONFIG,
  SECTION_START,
  visualSection,
  withSection,
} from "./visual.mjs";

const BRANCH = "ci-screenshots";

const token = process.env.GH_TOKEN ?? "";
const repo = process.env.GITHUB_REPOSITORY ?? "";
const pullNumber = process.env.PR_NUMBER ?? "";
const target = process.env.PR_TARGET ?? "main";
const sha = process.env.HEAD_SHA ?? "";
const base = (process.env.BASE_SHA ?? "").slice(0, 7);
const args = process.argv.slice(2);

if (!token || !repo || !pullNumber || !sha) {
  throw new Error("GH_TOKEN, GITHUB_REPOSITORY, PR_NUMBER and HEAD_SHA must be set.");
}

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
 * Rewrites the description's visual section, reading the body right before
 * writing so an edit made meanwhile is kept.
 *
 * @param {string} section
 * @param {{ onlyIfPresent?: boolean }} [options]
 */
async function updateDescription(section, { onlyIfPresent = false } = {}) {
  const pull = await api("GET", `pulls/${pullNumber}`);
  const body = String(pull?.body ?? "");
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

/**
 * Commits the images to the screenshots branch, under `pr-<n>/<sha>/`, and
 * returns where each one is served from. Another PR's job may push in between:
 * the folders never overlap, so a rebase always applies, and it is retried.
 *
 * @param {Map<string, string>} files  local path → name in the PR's folder
 * @returns {Map<string, string>} local path → URL
 */
function upload(files) {
  const folder = `pr-${pullNumber}/${sha.slice(0, 7)}`;
  const dir = mkdtempSync(join(tmpdir(), "screenshots-"));
  const remote = `https://github.com/${repo}.git`;

  let exists = true;
  try {
    git(
      "fetch",
      "--quiet",
      "--depth=1",
      remote,
      `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`,
    );
  } catch {
    exists = false;
  }
  if (exists) git("worktree", "add", "--quiet", "--detach", dir, `origin/${BRANCH}`);
  else git("worktree", "add", "--quiet", "--orphan", "-b", BRANCH, dir);

  mkdirSync(join(dir, folder), { recursive: true });
  for (const [from, name] of files) copyFileSync(from, join(dir, folder, name));
  // Written every time, so a branch created again from nothing has it too.
  writeFileSync(join(dir, "vercel.json"), SCREENSHOTS_VERCEL_CONFIG);

  const inTree = (/** @type {string[]} */ ...command) => git("-C", dir, ...command);
  inTree("add", "--all");
  inTree(
    "-c",
    "user.name=github-actions[bot]",
    "-c",
    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
    "commit",
    "--quiet",
    "-m",
    `Screenshots for #${pullNumber} at ${sha.slice(0, 7)}`,
  );

  for (let attempt = 1; ; attempt += 1) {
    try {
      inTree("push", "--quiet", remote, `HEAD:refs/heads/${BRANCH}`);
      break;
    } catch (error) {
      if (attempt === 4) throw error;
      inTree("fetch", "--quiet", remote, BRANCH);
      inTree("rebase", "--quiet", "FETCH_HEAD");
    }
  }

  return new Map(
    [...files].map(([from, name]) => [
      from,
      `https://github.com/${repo}/blob/${BRANCH}/${folder}/${name}?raw=true`,
    ]),
  );
}

/* ==== The three ways a run ends ==== */

if (args.includes("--no-ui-changes")) {
  // A section from an earlier push would now be out of date.
  await updateDescription("## Visual review\n\nNo UI files changed in the latest push.", {
    onlyIfPresent: true,
  });
  summary("No UI files changed: nothing to photograph.");
  process.exit(0);
}

const failed = args.find((arg) => arg.startsWith("--failed="));
if (failed) {
  const reason = failed.slice("--failed=".length);
  const section = visualSection({ found: null, reason, url: (path) => path, base, target });
  await updateDescription(section);
  summary(section);
  // The pages could not be compared: that is a broken job, not a pass.
  process.exit(1);
}

const reportPath = args[0];
if (!reportPath) throw new Error("Give the path of Playwright's JSON report.");
const found = classify(JSON.parse(readFileSync(reportPath, "utf8")));

/** @type {Map<string, string>} */
const files = new Map();
for (const screen of found.changed) {
  files.set(screen.expected ?? "", `${screen.name}-before.png`);
  files.set(screen.actual ?? "", `${screen.name}-after.png`);
  if (screen.diff) files.set(screen.diff, `${screen.name}-diff.png`);
}
for (const screen of found.added) files.set(screen.actual ?? "", `${screen.name}-after.png`);

const urls = files.size > 0 ? upload(files) : new Map();
const section = visualSection({ found, url: (path) => urls.get(path) ?? path, base, target });

await updateDescription(section);
summary(section);

console.info(
  `[visual] ${found.changed.length} changed, ${found.added.length} new, ${found.broken.length} not photographed, of ${found.total}.`,
);
// Changes are the answer; only screens that could not be photographed fail the job.
if (found.broken.length > 0) process.exit(1);
