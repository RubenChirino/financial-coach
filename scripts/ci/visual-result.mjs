/**
 * What the capture job hands to the report job: a folder with `result.json`
 * and the images it names, uploaded as an artifact.
 *
 * The capture job runs the PR's code and its dependencies; the report job
 * holds the token that writes to the repository. So the reader trusts nothing
 * here: it accepts only known fields, and only PNG files inside the folder,
 * under names it works out itself. Whatever it accepts becomes public.
 *
 * Every value that leaves `readResult` has just matched an allowlist (a set of
 * known values, or a regular expression anchored at both ends) in the function
 * that returns it. That is the check CodeQL's js/file-access-to-http looks for
 * before file data reaches a request: the report job sends these values to
 * GitHub's API in the PR description.
 */

import {
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

/**
 * @typedef {import("./visual.mjs").Comparison} Comparison
 * @typedef {"no-ui" | "base-build" | "base-photos" | "branch-photos" | "compared"} Outcome
 * @typedef {{ outcome: Outcome, base: string, found: Comparison | null }} Result
 */

const OUTCOMES = ["no-ui", "base-build", "base-photos", "branch-photos", "compared"];
const SCREEN_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const COUNT = /^(0|[1-9][0-9]{0,2})$/;
/** Printable ASCII without the backtick, so it cannot leave a Markdown code span. */
const PLAIN_TEXT = /^[\x20-\x5f\x61-\x7e]*$/;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_SCREENS = 500;

/**
 * Writes the folder. `found` names the images by where Playwright left them.
 *
 * @param {string} dir
 * @param {Result} result
 */
export function writeResult(dir, { outcome, base, found }) {
  mkdirSync(dir, { recursive: true });
  const keep = (/** @type {string | undefined} */ from, /** @type {string} */ name) =>
    copyFileSync(from ?? "", join(dir, name));

  for (const screen of found?.changed ?? []) {
    keep(screen.expected, `${screen.name}-before.png`);
    keep(screen.actual, `${screen.name}-after.png`);
    if (screen.diff) keep(screen.diff, `${screen.name}-diff.png`);
  }
  for (const screen of found?.added ?? []) keep(screen.actual, `${screen.name}-after.png`);

  writeFileSync(
    join(dir, "result.json"),
    JSON.stringify({
      outcome,
      base,
      found: found && {
        changed: found.changed.map(({ name, diff }) => ({ name, diff: Boolean(diff) })),
        added: found.added.map(({ name }) => ({ name })),
        broken: found.broken,
        total: found.total,
      },
    }),
  );
}

/**
 * Reads the folder back, with every image as a file name in it. Throws on
 * anything `writeResult` would not have written.
 *
 * @param {string} dir
 * @returns {Result}
 */
export function readResult(dir) {
  const raw = JSON.parse(readRegular(dir, "result.json", (file) => readFileSync(file, "utf8")));
  const outcome = knownOutcome(raw.outcome);
  const base = commit(raw.base);
  if (outcome !== "compared") return { outcome, base, found: null };

  const { changed, added, broken } = raw.found;
  const total = count(raw.found.total);
  for (const list of [changed, added, broken]) {
    if (!Array.isArray(list) || list.length > MAX_SCREENS) throw new Error("Bad screen list.");
  }

  return {
    outcome,
    base,
    found: {
      changed: changed.map((/** @type {any} */ screen) => {
        const name = screenName(screen.name);
        return {
          name,
          expected: image(dir, `${name}-before.png`),
          actual: image(dir, `${name}-after.png`),
          diff: screen.diff ? image(dir, `${name}-diff.png`) : undefined,
        };
      }),
      added: added.map((/** @type {any} */ screen) => {
        const name = screenName(screen.name);
        return { name, actual: image(dir, `${name}-after.png`) };
      }),
      broken: broken.map((/** @type {any} */ screen) => ({
        name: plainText(screen.name, 80),
        error: plainText(screen.error, 300),
      })),
      total,
    },
  };
}

/** @param {unknown} value @returns {Outcome} */
function knownOutcome(value) {
  const outcome = typeof value === "string" ? value : "";
  if (OUTCOMES.includes(outcome)) return /** @type {Outcome} */ (outcome);
  throw new Error("Unknown outcome.");
}

/** @param {unknown} value */
function commit(value) {
  const sha = typeof value === "string" ? value : "";
  if (COMMIT.test(sha)) return sha;
  throw new Error("The base is not a commit.");
}

/** A whole number of screens, from 0 to MAX_SCREENS. @param {unknown} value */
function count(value) {
  const digits = typeof value === "number" ? String(value) : "";
  if (COUNT.test(digits) && Number(digits) <= MAX_SCREENS) return Number(digits);
  throw new Error("Bad total.");
}

/** @param {unknown} value */
function screenName(value) {
  const name = typeof value === "string" ? value : "";
  if (SCREEN_NAME.test(name)) return name;
  throw new Error("A screen's name must be lowercase letters, digits and dashes.");
}

/** Text safe inside a Markdown code span. @param {unknown} value @param {number} max */
function plainText(value, max) {
  const text = String(value)
    .replace(/[^\x20-\x7e]|`/g, " ")
    .trim()
    .slice(0, max);
  if (PLAIN_TEXT.test(text)) return text;
  // Unreachable: the replace above leaves nothing else.
  throw new Error("Text outside printable ASCII.");
}

/**
 * Opens a file that is in `dir` itself, not a link out of it, and reads it.
 * Everything is checked on the open file, so what is checked is what is read
 * even if the name points elsewhere a moment later.
 *
 * @template T
 * @param {string} dir
 * @param {string} name
 * @param {(file: number, size: number) => T} read
 * @returns {T}
 */
function readRegular(dir, name, read) {
  // Not waiting on a pipe, which would block the open for good.
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const file = open(join(dir, name), flags, name);
  try {
    const stat = fstatSync(file);
    if (!stat.isFile()) throw new Error(`${name} is not a regular file.`);
    return read(file, stat.size);
  } finally {
    closeSync(file);
  }
}

/** @param {string} path @param {number} flags @param {string} name */
function open(path, flags, name) {
  try {
    return openSync(path, flags);
  } catch (error) {
    // What O_NOFOLLOW answers to a link.
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ELOOP") throw error;
    throw new Error(`${name} is not a regular file.`);
  }
}

/**
 * Checks the image and returns its name: the one asked for, never anything
 * read from the file.
 *
 * @param {string} dir @param {string} name
 */
function image(dir, name) {
  readRegular(dir, name, (file, size) => {
    if (size > MAX_IMAGE_BYTES) throw new Error(`${name} is too big.`);
    const head = Buffer.alloc(PNG.length);
    readSync(file, head);
    if (!head.equals(PNG)) throw new Error(`${name} is not a PNG.`);
  });
  return name;
}
