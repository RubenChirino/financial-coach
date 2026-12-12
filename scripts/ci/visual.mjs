/**
 * The visual review's decisions, apart from git, Playwright and GitHub so they
 * can be tested (visual.test.ts): which changes can alter what a page looks
 * like, what a comparison run found, and what the PR is told about it.
 */

/** Files whose change can alter a page's pixels. */
const VISUAL_PATHS = [
  /^src\/components\//,
  /^src\/app\/.*\.(tsx|css)$/,
  /^src\/app\/fonts(\.ts|\/.*\.woff2)$/,
  /^src\/styles\//,
  // What the pages say is what they look like, too.
  /^src\/messages\//,
  /^public\//,
  /^postcss\.config\./,
  /^next\.config\./,
  /^components\.json$/,
  // A UI library upgrade changes pages without touching a component.
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  // The data the pages are photographed with, and the harness itself: a
  // change to either is checked by photographing again.
  /^scripts\/seed-showcase/,
  /^e2e\/visual\//,
  /^playwright\.config\.ts$/,
  /^scripts\/ci\/visual/,
];

/**
 * The screenshots branch's own `vercel.json`: Vercel reads it from the pushed
 * commit, and an image-only branch has nothing to build.
 */
export const SCREENSHOTS_VERCEL_CONFIG = `${JSON.stringify({ git: { deploymentEnabled: false } }, null, 2)}\n`;

/** Where the PR description's section starts and ends. */
export const SECTION_START = "<!-- visual-review:start -->";
export const SECTION_END = "<!-- visual-review:end -->";

/**
 * The changed paths that can alter a page's pixels; empty when none can.
 *
 * @param {string[]} paths
 * @returns {string[]}
 */
export function visualChanges(paths) {
  return paths.filter((path) => VISUAL_PATHS.some((pattern) => pattern.test(path)));
}

/**
 * @typedef {{ name: string, expected?: string, actual?: string, diff?: string }} Screen
 * @typedef {{ changed: Screen[], added: Screen[], broken: { name: string, error: string }[], total: number }} Comparison
 */

/**
 * What the branch's run found, from Playwright's JSON report: screens that
 * differ from the base (with their images), screens the base doesn't have,
 * and screens that could not be photographed at all. A run that stopped
 * halfway (the server died, say) still writes a report, so an error outside
 * any test and a screen without a result count as not photographed too.
 *
 * @param {any} report  Playwright's JSON report of the `visual` project
 * @returns {Comparison}
 */
export function classify(report) {
  /** @type {Comparison} */
  const found = { changed: [], added: [], broken: [], total: 0 };

  /** @param {any} suite */
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        if (test.projectName !== "visual") continue;
        found.total += 1;
        const result = test.results?.at(-1);
        // "skipped" is a test the run never got to: none here skips itself.
        if (!result || result.status === "skipped") {
          found.broken.push({ name: spec.title, error: "the run stopped before this screen" });
        } else {
          sort(found, result, spec.title);
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };

  for (const suite of report.suites ?? []) walk(suite);
  for (const error of report.errors ?? []) {
    found.broken.push({ name: "the run itself", error: firstLine(error.message) });
  }
  if (found.total === 0 && found.broken.length === 0) {
    found.broken.push({ name: "the run itself", error: "no screen was photographed" });
  }
  return found;
}

/**
 * Files one screen's result under changed, added or broken; an unchanged
 * screen under none.
 *
 * @param {Comparison} found
 * @param {any} result  the screen's last attempt
 * @param {string} title  the test's title, when no image names the screen
 */
function sort(found, result, title) {
  /** @type {Record<string, string>} */
  const images = {};
  for (const attachment of result.attachments ?? []) {
    const kind = /-(expected|actual|diff|new)\.png$/.exec(attachment.name ?? "")?.[1];
    if (kind && attachment.path) images[kind] = attachment.path;
  }
  const name = screenName(result.attachments ?? []) ?? title;

  // A new screen passes: there was nothing to compare it with.
  if (images.new) {
    found.added.push({ name, actual: images.new });
    return;
  }
  if (result.status === "passed") return;
  if (images.expected && images.actual) {
    // A page whose height changed has no diff image: the pair says it all.
    found.changed.push({
      name,
      expected: images.expected,
      actual: images.actual,
      diff: images.diff,
    });
    return;
  }
  found.broken.push({
    name,
    error: firstLine(result.errors?.[0]?.message ?? result.error?.message),
  });
}

/** An error's first line, as plain text. @param {unknown} message */
function firstLine(message) {
  // Playwright colours its messages for a terminal: drop the colour codes.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts each colour code
  const plain = String(message ?? "unknown error").replace(/\u001b\[[0-9;]*m/g, "");
  return plain.split("\n")[0] ?? "";
}

/** `home-desktop` from `home-desktop-actual.png`. @param {{ name?: string }[]} attachments */
function screenName(attachments) {
  for (const attachment of attachments) {
    const match = /^(.+)-(expected|actual|diff|new)\.png$/.exec(attachment.name ?? "");
    if (match) return match[1];
  }
  return null;
}

/**
 * The PR description's visual section.
 *
 * @param {{ found: Comparison | null, reason?: string, url: (path: string) => string, base: string, head: string, target: string }} input
 *   `url` turns a screen's image into where it was uploaded; `target` is the
 *   PR's base branch, `base` the commit compared with, `head` the PR's commit
 *   that was photographed.
 */
export function visualSection({ found, reason = "", url, base, head, target }) {
  const parts = ["## Visual review"];

  if (!found) {
    parts.push(
      `⚠️ The screenshots of ${head} could not be compared: ${reason}. Check the affected pages by hand.`,
    );
    return parts.join("\n\n");
  }

  const differing = found.changed.length + found.added.length;
  parts.push(
    differing === 0 && found.broken.length === 0
      ? `✅ All ${found.total} screens at ${head} look the same as on \`${target}\` (${base}).`
      : `**${differing} of ${found.total} screens changed** at ${head}, compared with \`${target}\` (${base}). Each one below shows the page before and after this PR.`,
  );

  found.changed.forEach((screen, index) => {
    const diff = screen.diff
      ? [
          "",
          "<details><summary>Diff (changed pixels in red)</summary>",
          "",
          `<img src="${url(screen.diff)}" width="420">`,
          "</details>",
        ]
      : ["", "<sub>The page's height changed, so there is no pixel diff.</sub>"];
    parts.push(
      [
        // The first two open, the rest one click away: a full redesign can change every page.
        `<details${index < 2 ? " open" : ""}><summary><b>${screen.name}</b></summary>`,
        "",
        `| Before (\`${target}\`) | After (this PR) |`,
        "| --- | --- |",
        `| <img src="${url(screen.expected ?? "")}" width="420"> | <img src="${url(screen.actual ?? "")}" width="420"> |`,
        ...diff,
        "</details>",
      ].join("\n"),
    );
  });

  for (const screen of found.added) {
    parts.push(
      [
        `<details><summary><b>${screen.name}</b> (new: not on \`${target}\`)</summary>`,
        "",
        `<img src="${url(screen.actual ?? "")}" width="420">`,
        "</details>",
      ].join("\n"),
    );
  }

  if (found.broken.length > 0) {
    parts.push(
      `Could not be photographed:\n${found.broken.map((screen) => `- \`${screen.name}\`: \`${screen.error}\``).join("\n")}`,
    );
  }

  parts.push(
    "<sub>Full-page screenshots at 1280×800 and 390×844 of the showcase data, compared with Playwright · `scripts/ci/visual-report.mjs`</sub>",
  );
  return parts.join("\n\n");
}

/**
 * The description with its visual section replaced, or added at the end.
 *
 * @param {string} body
 * @param {string} section
 */
export function withSection(body, section) {
  const block = `${SECTION_START}\n${section}\n${SECTION_END}`;
  const start = body.indexOf(SECTION_START);
  const end = body.indexOf(SECTION_END);
  if (start !== -1 && end > start) {
    return body.slice(0, start) + block + body.slice(end + SECTION_END.length);
  }
  return `${body.trimEnd()}\n\n${block}\n`;
}
