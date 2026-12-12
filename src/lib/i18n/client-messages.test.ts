import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import { CLIENT_MESSAGE_PATHS, PAGE_MESSAGE_PATHS, pickMessages } from "./client-messages";

function clientFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name))
    .map((e) => join(e.parentPath, e.name))
    .filter((path) => readFileSync(path, "utf8").startsWith('"use client"'));
}

/** Every namespace `file` asks for. */
const namespaces = (file: string) =>
  [...readFileSync(file, "utf8").matchAll(/useTranslations\(\s*"([^"]+)"\s*\)/g)].map(
    (m) => m[1] as string,
  );
const within = (ns: string, path: string) => ns === path || ns.startsWith(`${path}.`);

const covered = (ns: string) =>
  [...CLIENT_MESSAGE_PATHS, ...PAGE_MESSAGE_PATHS].some((p) => within(ns, p));

describe("client messages", () => {
  it("covers every namespace a client component asks for", () => {
    const used = new Set(clientFiles("src").flatMap(namespaces));
    expect(used.size).toBeGreaterThan(5);
    expect([...used].filter((ns) => !covered(ns))).toEqual([]);
  });

  // Ownership only: that the messages reach the components is
  // page-messages.test.tsx's to show.
  it("has a page that hands over each page namespace, and no component outside it", () => {
    for (const ns of PAGE_MESSAGE_PATHS) {
      const source = readFileSync(`src/app/(app)/${ns}/page.tsx`, "utf8");
      expect(source).toContain("<PageMessages");
      expect(source).toMatch(new RegExp(`messages\\.${ns}\\b`));
      const users = clientFiles("src").filter((f) => namespaces(f).some((n) => within(n, ns)));
      expect(users.length).toBeGreaterThan(0);
      expect(users.filter((f) => !f.startsWith(join("src", "app", "(app)", ns) + sep))).toEqual([]);
    }
  });

  it("keeps the picked paths and drops the rest", () => {
    const picked = pickMessages(en, CLIENT_MESSAGE_PATHS) as typeof en;
    expect(picked.bank).toEqual(en.bank);
    expect(picked.advisor.chat).toEqual(en.advisor.chat);
    expect(picked.app.name).toBe(en.app.name);
    expect(picked.dashboard.subtitleGreeting).toBe(en.dashboard.subtitleGreeting);
    expect(Object.keys(picked.dashboard).sort()).toEqual(["subtitle", "subtitleGreeting", "title"]);
    expect(picked.nav.hubs).toEqual(en.nav.hubs);
    expect(picked.stories).toEqual(en.stories);
    expect(picked).not.toHaveProperty("insights");
    expect(picked).not.toHaveProperty("recap");
    expect(picked).not.toHaveProperty("tours");
    expect(JSON.stringify(picked).length).toBeLessThan(JSON.stringify(en).length);
  });
});
