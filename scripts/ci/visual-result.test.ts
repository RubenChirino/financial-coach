import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error: plain ES module with JSDoc types, run by node in CI.
import * as result from "./visual-result.mjs";

type Screen = { name: string; expected?: string; actual?: string; diff?: string };
type Result = {
  outcome: string;
  base: string;
  found: {
    changed: Screen[];
    added: Screen[];
    broken: { name: string; error: string }[];
    total: number;
  } | null;
};
const { readResult, writeResult } = result as {
  writeResult: (dir: string, result: Result) => void;
  readResult: (dir: string) => Result;
};

const BASE = "a".repeat(40);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

let scratch: string;
let dir: string;
let shot: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "visual-result-"));
  dir = join(scratch, "result");
  shot = join(scratch, "shot.png");
  writeFileSync(shot, PNG);
});
afterEach(() => rmSync(scratch, { recursive: true, force: true }));

function write(changed: Screen[], broken: { name: string; error: string }[] = []) {
  writeResult(dir, {
    outcome: "compared",
    base: BASE,
    found: { changed, added: [{ name: "travels-phone", actual: shot }], broken, total: 4 },
  });
}

describe("the capture job's result", () => {
  it("reads back what was written, with images as names in the folder", () => {
    write([
      { name: "goals-desktop", expected: shot, actual: shot, diff: shot },
      { name: "home-phone", expected: shot, actual: shot },
    ]);
    expect(readResult(dir)).toEqual({
      outcome: "compared",
      base: BASE,
      found: {
        changed: [
          {
            name: "goals-desktop",
            expected: "goals-desktop-before.png",
            actual: "goals-desktop-after.png",
            diff: "goals-desktop-diff.png",
          },
          {
            name: "home-phone",
            expected: "home-phone-before.png",
            actual: "home-phone-after.png",
            diff: undefined,
          },
        ],
        added: [{ name: "travels-phone", actual: "travels-phone-after.png" }],
        broken: [],
        total: 4,
      },
    });
  });

  it("keeps only the outcome when there was no comparison", () => {
    writeResult(dir, { outcome: "base-build", base: BASE, found: null });
    expect(readResult(dir)).toEqual({ outcome: "base-build", base: BASE, found: null });
  });

  it("refuses a file that is not a PNG", () => {
    write([{ name: "home-phone", expected: shot, actual: shot }]);
    writeFileSync(join(dir, "home-phone-after.png"), "APP_SECRET=1234");
    expect(() => readResult(dir)).toThrow("home-phone-after.png is not a PNG");
  });

  it("refuses a link, even to an image", () => {
    write([{ name: "home-phone", expected: shot, actual: shot }]);
    rmSync(join(dir, "home-phone-after.png"));
    symlinkSync(shot, join(dir, "home-phone-after.png"));
    expect(() => readResult(dir)).toThrow("not a regular file");
  });

  it("refuses a name that leaves the folder, and an unknown outcome", () => {
    write([{ name: "home-phone", expected: shot, actual: shot }]);
    const path = join(dir, "result.json");
    const json = readFileSync(path, "utf8");
    writeFileSync(path, json.replace("home-phone", "../shot"));
    expect(() => readResult(dir)).toThrow("A screen's name");
    writeFileSync(path, json.replace('"compared"', '"fine"'));
    expect(() => readResult(dir)).toThrow("Unknown outcome");
  });

  it("refuses a base that is not a commit, and a total that is not a count of screens", () => {
    write([]);
    const path = join(dir, "result.json");
    const json = readFileSync(path, "utf8");
    writeFileSync(path, json.replace(BASE, `${BASE.slice(0, 39)}\``));
    expect(() => readResult(dir)).toThrow("not a commit");
    for (const total of ["-1", "1.5", "501", '"4"', "1e3"]) {
      writeFileSync(path, json.replace('"total":4', `"total":${total}`));
      expect(() => readResult(dir)).toThrow("Bad total");
    }
    writeFileSync(path, json.replace('"total":4', '"total":0'));
    expect(readResult(dir).found?.total).toBe(0);
  });

  it("keeps an error's text inside its code span", () => {
    write([], [{ name: "goals", error: "`</details>\n@someone" }]);
    expect(readResult(dir).found?.broken).toEqual([
      { name: "goals", error: "</details> @someone" },
    ]);
  });
});
