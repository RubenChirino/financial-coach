/**
 * What the capture job hands to the report job: a folder with `result.json`
 * and the images it names, uploaded as an artifact.
 *
 * The capture job runs the PR's code and its dependencies; the report job
 * holds the token that writes to the repository. So the reader trusts nothing
 * here: it accepts only known fields, and only PNG files inside the folder,
 * under names it works out itself. Whatever it accepts becomes public.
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
  if (!OUTCOMES.includes(raw.outcome)) throw new Error("Unknown outcome.");
  if (!/^[0-9a-f]{40}$/.test(raw.base)) throw new Error("The base is not a commit.");
  if (raw.outcome !== "compared") return { outcome: raw.outcome, base: raw.base, found: null };

  const { changed, added, broken, total } = raw.found;
  if (!Number.isInteger(total) || total < 0 || total > MAX_SCREENS) throw new Error("Bad total.");
  for (const list of [changed, added, broken]) {
    if (!Array.isArray(list) || list.length > MAX_SCREENS) throw new Error("Bad screen list.");
  }

  return {
    outcome: raw.outcome,
    base: raw.base,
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

/** @param {unknown} name */
function screenName(name) {
  if (typeof name !== "string" || !SCREEN_NAME.test(name)) {
    throw new Error("A screen's name must be lowercase letters, digits and dashes.");
  }
  return name;
}

/** Text safe inside a Markdown code span. @param {unknown} text @param {number} max */
function plainText(text, max) {
  return String(text)
    .replace(/[^\x20-\x7e]|`/g, " ")
    .trim()
    .slice(0, max);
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

/** Checks the image and returns its name. @param {string} dir @param {string} name */
function image(dir, name) {
  return readRegular(dir, name, (file, size) => {
    if (size > MAX_IMAGE_BYTES) throw new Error(`${name} is too big.`);
    const head = Buffer.alloc(PNG.length);
    readSync(file, head);
    if (!head.equals(PNG)) throw new Error(`${name} is not a PNG.`);
    return name;
  });
}
