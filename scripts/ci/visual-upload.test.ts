import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error: plain ES module with JSDoc types, run by node in CI.
import * as upload from "./visual-upload.mjs";

const { publishScreenshots } = upload as {
  publishScreenshots: (input: {
    git: (...command: string[]) => string;
    remote: string;
    branch: string;
    folder: string;
    files: Map<string, string>;
    message: string;
  }) => void;
};

const BRANCH = "ci-screenshots";

function git(...command: string[]): string {
  return execFileSync("git", command, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** The dev container has no git; CI does. */
const hasGit = (() => {
  try {
    git("--version");
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasGit)("publishScreenshots", () => {
  let dir: string;
  let remote: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "visual-upload-"));
    remote = join(dir, "remote.git");
    git("init", "--quiet", "--bare", remote);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function publish(folder: string, content: string, run = git) {
    const image = join(dir, "image.png");
    writeFileSync(image, content);
    publishScreenshots({
      git: run,
      remote,
      branch: BRANCH,
      folder,
      files: new Map([[image, "home-after.png"]]),
      message: folder,
    });
  }

  const onBranch = (...command: string[]) => git("-C", remote, ...command);
  const paths = () => onBranch("ls-tree", "-r", "--name-only", BRANCH).split("\n");
  const commits = () => Number(onBranch("rev-list", "--count", BRANCH));

  it("creates the branch, then adds to it", () => {
    publish("pr-1/aaaaaaa", "one");
    publish("pr-2/bbbbbbb", "two");
    expect(paths()).toEqual([
      "pr-1/aaaaaaa/home-after.png",
      "pr-2/bbbbbbb/home-after.png",
      "vercel.json",
    ]);
    expect(commits()).toBe(2);
  });

  it("succeeds without a commit when the images are already there", () => {
    publish("pr-1/aaaaaaa", "one");
    publish("pr-1/aaaaaaa", "one");
    expect(commits()).toBe(1);
  });

  it("doesn't bring back what the cleanup removed while it was pushing", () => {
    publish("pr-1/aaaaaaa", "one");
    publish("pr-2/bbbbbbb", "two");

    // As visual-cleanup.yml does: one parentless commit without pr-1, put in
    // place after this upload read the branch and before it pushes.
    let cleaned = false;
    publish("pr-3/ccccccc", "three", (...command) => {
      if (command.includes("push") && !cleaned) {
        cleaned = true;
        const kept = onBranch("ls-tree", BRANCH)
          .split("\n")
          .filter((line) => !line.endsWith("\tpr-1"))
          .join("\n");
        const tree = execFileSync("git", ["-C", remote, "mktree"], {
          encoding: "utf8",
          input: `${kept}\n`,
        }).trim();
        const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
        const fresh = onBranch(...identity, "commit-tree", tree, "-m", "cleanup");
        onBranch("update-ref", `refs/heads/${BRANCH}`, fresh);
      }
      return git(...command);
    });

    expect(cleaned).toBe(true);
    expect(paths()).toEqual([
      "pr-2/bbbbbbb/home-after.png",
      "pr-3/ccccccc/home-after.png",
      "vercel.json",
    ]);
  });
});
