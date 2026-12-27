import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getTableName, is } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import { HUBS } from "@/components/shell/hubs";
import * as schema from "@/db/schema";
// @ts-expect-error: plain ES module with JSDoc types, run by node.
import { fileFor } from "../serve.mjs";
import { CHAPTERS } from "./chapters";
import { LANGS } from "./lib/text";
import { renderAtlas } from "./render";

/**
 * Keeps the atlas true. It explains the project, so when the project gains a
 * table, a library, a page or a chart, the atlas has to say so; and what it
 * points at has to exist.
 *
 * Fix a failure by editing `atlas/source`, then run `pnpm atlas:build` in the
 * dev container and commit the pages it writes.
 */
const ROOT = process.cwd();
const ATLAS = path.join(ROOT, "atlas");
const files = renderAtlas();
const pages = [...files].filter(([name]) => /^(en|es)\/.*\.html$/.test(name));
const english = pages
  .filter(([name]) => name.startsWith("en/"))
  .map(([, html]) => html)
  .join("\n");

const all = (html: string, pattern: RegExp): string[] =>
  [...html.matchAll(pattern)].map((m) => m[1] ?? "");
const missing = (wanted: readonly string[], have: readonly string[]) => {
  const known = new Set(have);
  return wanted.filter((w) => !known.has(w));
};

describe("the atlas covers the project", () => {
  it("every database table", () => {
    const tables = Object.values(schema)
      .filter((v) => is(v, SQLiteTable))
      .map((t) => getTableName(t as SQLiteTable));
    const told = all(english, /data-table="([^"]+)"/g);
    expect(tables.length).toBeGreaterThan(0);
    expect(missing(tables, told), "add them to atlas/source/lib/tables.ts").toEqual([]);
    expect(missing(told, tables), "these tables are gone").toEqual([]);
  });

  it("every direct dependency", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const used = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const told = all(english, /data-library="([^"]+)"/g);
    expect(missing(used, told), "add them to atlas/source/lib/libraries.ts").toEqual([]);
    expect(missing(told, used), "these libraries are gone").toEqual([]);
  });

  it("every page of the app", () => {
    const hrefs = HUBS.flatMap((h) => h.sections.map((s) => s.href));
    expect(missing(hrefs, all(english, /data-page="([^"]+)"/g))).toEqual([]);
  });

  it("every chart", () => {
    const charts = readdirSync(path.join(ROOT, "src/components/charts"))
      .filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
      .map((f) => f.replace(".tsx", ""));
    const told = all(english, /data-chart="([^"]+)"/g);
    expect(missing(charts, told), "add them to atlas/source/chapters/charts.tsx").toEqual([]);
    expect(missing(told, charts), "these charts are gone").toEqual([]);
  });
});

describe("the atlas points at things that exist", () => {
  it("files and folders of the repository", () => {
    const cited = new Set(pages.flatMap(([, html]) => all(html, /data-file="([^"]+)"/g)));
    expect(cited.size).toBeGreaterThan(0);
    expect([...cited].filter((f) => !existsSync(path.join(ROOT, f)))).toEqual([]);
  });

  it("its own pages and sections", () => {
    const ids = new Map(pages.map(([name, html]) => [name, new Set(all(html, / id="([^"]+)"/g))]));
    const broken: string[] = [];
    for (const [name, html] of pages) {
      for (const href of all(html, /<a [^>]*?href="([^"]+)"/g)) {
        if (/^https:/.test(href)) continue;
        const [target = "", anchor] = href.split("#");
        const page = target ? path.posix.join(path.posix.dirname(name), target) : name;
        const known = ids.get(page);
        if (!known || (anchor && !known.has(anchor))) broken.push(`${name} → ${href}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("no address outside the repository", () => {
    const outside = pages.flatMap(([, html]) =>
      all(html, /(?:src|href)="(https?:[^"]+)"/g).filter(
        (url) => !url.startsWith("https://github.com/RubenChirino/financial-coach/"),
      ),
    );
    expect(outside).toEqual([]);
  });
});

describe("both languages", () => {
  it("have the same pages, with the same sections", () => {
    const outline = (lang: string) =>
      pages
        .filter(([name]) => name.startsWith(`${lang}/`))
        .map(([name, html]) => [name.slice(3), all(html, /<section id="([^"]+)" aria-l/g)]);
    expect(outline("es")).toEqual(outline("en"));
    expect(outline("en")).toHaveLength(CHAPTERS.length);
  });

  it("have no id twice on a page", () => {
    const twice = pages.flatMap(([name, html]) => {
      const ids = all(html, /<[^>]+? id="([^"]+)"/g);
      return ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `${name}#${id}`);
    });
    expect(twice).toEqual([]);
  });
});

describe("the committed pages", () => {
  const stale = "run `pnpm atlas:build` in the dev container and commit the result";

  it("are the chapters in atlas/source", () => {
    const written = LANGS.flatMap((lang) =>
      readdirSync(path.join(ATLAS, lang)).map((f) => `${lang}/${f}`),
    );
    expect(written.sort(), stale).toEqual(
      [...files.keys()].filter((f) => f !== "index.html").sort(),
    );
  });

  it("say what atlas/source says", () => {
    const words = (html: string) => all(html, /name="atlas-words" content="([^"]+)"/g)[0];
    const old = pages
      .filter(([name, html]) => {
        const written = path.join(ATLAS, name);
        return existsSync(written) && words(readFileSync(written, "utf8")) !== words(html);
      })
      .map(([name]) => name);
    expect(old, stale).toEqual([]);
  });

  it("use the app's current colours", () => {
    const tokens = readFileSync(path.join(ROOT, "src/styles/tides/tokens.css"), "utf8");
    const css = readFileSync(path.join(ATLAS, "assets/atlas.css"), "utf8").toLowerCase();
    const values = new Set(all(tokens, /--[\w-]+:\s*(#[0-9a-f]{6});/g));
    // The minifier shortens #ffffff to #fff.
    const short = (hex: string) => hex.replace(/^#(.)\1(.)\2(.)\3$/, "#$1$2$3");
    const gone = [...values].filter((v) => !css.includes(v) && !css.includes(short(v)));
    expect(gone, stale).toEqual([]);
  });
});

describe("the server behind `pnpm run atlas`", () => {
  it("serves the atlas", () => {
    expect(fileFor("/", ATLAS)).toBe(path.join(ATLAS, "index.html"));
    expect(fileFor("/en/index.html?x=1", ATLAS)).toBe(path.join(ATLAS, "en/index.html"));
  });

  it("never leaves its folder", () => {
    for (const url of [
      "/../package.json",
      "/%2e%2e/.env.local",
      "/..%2f.env.local",
      "/en/%2e%2e/%2e%2e/package.json",
      "//etc/passwd",
      "/%00",
      "/%zz",
      "/source/build.tsx",
    ]) {
      const file = fileFor(url, ATLAS);
      expect(file === null || file.startsWith(ATLAS + path.sep), url).toBe(true);
      expect(file === null || !/\.(tsx?|json|local)$/.test(file), url).toBe(true);
    }
  });
});
