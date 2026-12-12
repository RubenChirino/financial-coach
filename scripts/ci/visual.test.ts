import { describe, expect, it } from "vitest";
// @ts-expect-error: plain ES module with JSDoc types, run by node in CI.
import * as visual from "./visual.mjs";

const { classify, visualChanges, visualSection, withSection, SECTION_START, SECTION_END } =
  visual as {
    classify: (report: unknown) => {
      changed: { name: string; expected?: string; actual?: string; diff?: string }[];
      added: { name: string; actual?: string }[];
      broken: { name: string; error: string }[];
      total: number;
    };
    visualChanges: (paths: string[]) => string[];
    visualSection: (input: {
      found: ReturnType<typeof classify> | null;
      reason?: string;
      url: (path: string) => string;
      base: string;
      head: string;
      target: string;
    }) => string;
    withSection: (body: string, section: string) => string;
    SECTION_START: string;
    SECTION_END: string;
  };

type Attachment = { name: string; path: string };

/** A Playwright JSON report, cut down to the fields the classifier reads. */
function report(tests: [string, string, Attachment[]][]) {
  return {
    suites: [
      {
        title: "setup.ts",
        specs: [
          { title: "setup", tests: [{ projectName: "setup", results: [{ status: "passed" }] }] },
        ],
      },
      {
        title: "visual.spec.ts",
        suites: [
          {
            title: "desktop",
            specs: tests.map(([title, status, attachments]) => ({
              title,
              tests: [
                {
                  projectName: "visual",
                  results: [
                    {
                      status,
                      attachments,
                      errors: [{ message: "\u001b[31mTimed out\u001b[39m\nmore" }],
                    },
                  ],
                },
              ],
            })),
          },
        ],
      },
    ],
  };
}

const image = (name: string): Attachment => ({ name, path: `/out/${name}` });

describe("visualChanges", () => {
  it("counts components, pages, styles, messages, dependencies and the harness", () => {
    expect(
      visualChanges([
        "src/components/ui/button.tsx",
        "src/app/(app)/page.tsx",
        "src/app/fonts.ts",
        "src/app/fonts/inter-latin-opsz-normal.woff2",
        "src/app/fonts/OFL.txt",
        "src/app/api/health/route.ts",
        "src/styles/tides/base.css",
        "src/messages/en.json",
        "pnpm-lock.yaml",
        "scripts/seed-showcase.ts",
        "e2e/visual/pages.ts",
        "src/lib/predictions/forecast.ts",
        "README.md",
      ]),
    ).toEqual([
      "src/components/ui/button.tsx",
      "src/app/(app)/page.tsx",
      "src/app/fonts.ts",
      "src/app/fonts/inter-latin-opsz-normal.woff2",
      "src/styles/tides/base.css",
      "src/messages/en.json",
      "pnpm-lock.yaml",
      "scripts/seed-showcase.ts",
      "e2e/visual/pages.ts",
    ]);
  });

  it("leaves server code, tests and docs out", () => {
    expect(visualChanges(["src/lib/db.ts", "src/app/api/x/route.ts", "ARCHITECTURE.md"])).toEqual(
      [],
    );
  });
});

describe("classify", () => {
  const found = classify(
    report([
      ["home", "passed", []],
      [
        "goals",
        "failed",
        [
          image("goals-desktop-expected.png"),
          image("goals-desktop-actual.png"),
          image("goals-desktop-diff.png"),
        ],
      ],
      [
        "budgets",
        "failed",
        [image("budgets-desktop-expected.png"), image("budgets-desktop-actual.png")],
      ],
      ["travels", "passed", [image("travels-desktop-new.png")]],
      ["settings", "timedOut", []],
    ]),
  );

  it("counts only the visual project's screens", () => {
    expect(found.total).toBe(5);
  });

  it("keeps a changed screen's images, with or without a diff", () => {
    expect(found.changed).toEqual([
      {
        name: "goals-desktop",
        expected: "/out/goals-desktop-expected.png",
        actual: "/out/goals-desktop-actual.png",
        diff: "/out/goals-desktop-diff.png",
      },
      {
        name: "budgets-desktop",
        expected: "/out/budgets-desktop-expected.png",
        actual: "/out/budgets-desktop-actual.png",
        diff: undefined,
      },
    ]);
  });

  it("lists new screens and broken ones apart", () => {
    expect(found.added).toEqual([
      { name: "travels-desktop", actual: "/out/travels-desktop-new.png" },
    ]);
    expect(found.broken).toEqual([{ name: "settings", error: "Timed out" }]);
  });

  it("counts an error outside any test as not photographed", () => {
    const stopped = {
      ...report([["home", "passed", []]]),
      errors: [{ message: "\u001b[31mError: the web server exited early\u001b[39m\nmore" }],
    };
    expect(classify(stopped).broken).toEqual([
      { name: "the run itself", error: "Error: the web server exited early" },
    ]);
  });

  it("counts a screen the run never got to as not photographed", () => {
    const skipped = report([
      ["home", "passed", []],
      ["goals", "skipped", []],
    ]);
    const visualTest = { projectName: "visual", results: [] };
    skipped.suites.push({
      title: "visual.spec.ts",
      specs: [{ title: "budgets", tests: [visualTest] }],
    });
    expect(classify(skipped).broken.map(({ name }) => name)).toEqual(["goals", "budgets"]);
  });

  it("doesn't take a report without screens for a match", () => {
    expect(classify({ suites: [] }).broken).toEqual([
      { name: "the run itself", error: "no screen was photographed" },
    ]);
  });
});

describe("visualSection", () => {
  const url = (path: string) => `https://img/${path.split("/").pop()}`;

  it("says when nothing changed", () => {
    const section = visualSection({
      found: { changed: [], added: [], broken: [], total: 32 },
      url,
      base: "abc1234",
      head: "def5678",
      target: "main",
    });
    expect(section).toContain("All 32 screens at def5678 look the same as on `main` (abc1234)");
  });

  it("shows before and after side by side, and a diff when there is one", () => {
    const section = visualSection({
      found: classify(
        report([
          [
            "goals",
            "failed",
            [
              image("goals-desktop-expected.png"),
              image("goals-desktop-actual.png"),
              image("goals-desktop-diff.png"),
            ],
          ],
          [
            "budgets",
            "failed",
            [image("budgets-desktop-expected.png"), image("budgets-desktop-actual.png")],
          ],
        ]),
      ),
      url,
      base: "abc1234",
      head: "def5678",
      target: "main",
    });
    expect(section).toContain("**2 of 2 screens changed** at def5678");
    expect(section).toContain(
      '| <img src="https://img/goals-desktop-expected.png" width="420"> | <img src="https://img/goals-desktop-actual.png" width="420"> |',
    );
    expect(section).toContain("https://img/goals-desktop-diff.png");
    expect(section).toContain("no pixel diff");
  });

  it("says why when the comparison could not run", () => {
    expect(
      visualSection({
        found: null,
        reason: "the base did not build",
        url,
        base: "",
        head: "def5678",
        target: "main",
      }),
    ).toContain("could not be compared: the base did not build");
  });
});

describe("withSection", () => {
  it("adds the section at the end, then replaces it in place", () => {
    const once = withSection("Summary\n\nFooter", "## Visual review\n\nfirst");
    expect(once).toBe(
      `Summary\n\nFooter\n\n${SECTION_START}\n## Visual review\n\nfirst\n${SECTION_END}\n`,
    );
    const twice = withSection(once, "## Visual review\n\nsecond");
    expect(twice).toContain("second");
    expect(twice).not.toContain("first");
    expect(twice.indexOf(SECTION_START)).toBe(twice.lastIndexOf(SECTION_START));
  });
});
