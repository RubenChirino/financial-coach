/**
 * Puts a PR's images on the screenshots branch. Apart from the report so it
 * can be tested against a local repository (visual-upload.test.ts).
 */

import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCREENSHOTS_VERCEL_CONFIG } from "./visual.mjs";

const ATTEMPTS = 4;

/**
 * Commits the images on top of the branch's latest commit and pushes.
 *
 * The branch can move in between: another PR's job pushes, or the cleanup
 * rewrites it without the closed PRs' folders. The commit is then made again
 * from scratch on the new tip, never rebased: rebasing onto a rewritten branch
 * would bring back the folders the cleanup removed.
 *
 * @param {{
 *   git: (...command: string[]) => string,
 *   remote: string,
 *   branch: string,
 *   folder: string,
 *   files: Map<string, string>,
 *   message: string,
 * }} input  `files` is local path → name in `folder`
 */
export function publishScreenshots({ git, remote, branch, folder, files, message }) {
  for (let attempt = 1; ; attempt += 1) {
    const dir = mkdtempSync(join(tmpdir(), "screenshots-"));
    const inTree = (/** @type {string[]} */ ...command) => git("-C", dir, ...command);
    inTree("init", "--quiet");

    try {
      inTree("fetch", "--quiet", "--depth=1", remote, `refs/heads/${branch}`);
      inTree("checkout", "--quiet", "--detach", "FETCH_HEAD");
    } catch {
      // No branch yet: the commit below is its first. If the fetch failed for
      // another reason, the push is refused and this starts again.
    }

    mkdirSync(join(dir, folder), { recursive: true });
    for (const [from, name] of files) copyFileSync(from, join(dir, folder, name));
    // Written every time, so a branch created again from nothing has it too.
    writeFileSync(join(dir, "vercel.json"), SCREENSHOTS_VERCEL_CONFIG);

    inTree("add", "--all");
    // The job ran again on the same commit and took the same images.
    if (inTree("status", "--porcelain") === "") return;

    inTree(
      "-c",
      "user.name=github-actions[bot]",
      "-c",
      "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit",
      "--quiet",
      "-m",
      message,
    );
    try {
      inTree("push", "--quiet", remote, `HEAD:refs/heads/${branch}`);
      return;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
    }
  }
}
