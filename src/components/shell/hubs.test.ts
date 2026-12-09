import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { HUBS, hubFor, matches, sectionFor, visibleHubs } from "./hubs";

const lookup = (messages: unknown, key: string): unknown =>
  key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], messages);

/** The page file behind an app URL (query and hash ignored). */
function pageFile(href: string): string {
  const path = new URL(href, "http://x").pathname;
  return join("src/app/(app)", path, "page.tsx");
}

const sections = HUBS.flatMap((h) => h.sections.map((s) => ({ hub: h.id, ...s })));

describe("hubs", () => {
  it("has five hubs in order, each linking to its first section", () => {
    expect(HUBS.map((h) => h.id)).toEqual(["home", "money", "plan", "invest", "coach"]);
    for (const hub of HUBS) expect(hub.href).toBe(hub.sections[0]?.href);
  });

  it("only links to pages that exist", () => {
    for (const s of sections) expect(existsSync(pageFile(s.href)), s.href).toBe(true);
  });

  it("puts every app page in exactly one hub, except settings", () => {
    const pages = [
      "/",
      "/transactions",
      "/banks",
      "/subscriptions",
      "/travels",
      "/import",
      "/categories",
      "/goals",
      "/predictions",
      "/opportunities",
      "/investments",
      "/advisor",
    ];
    for (const page of pages) {
      expect(existsSync(pageFile(page)), page).toBe(true);
      expect(
        sections.filter((s) => matches(page, s.href)),
        page,
      ).toHaveLength(1);
    }
    expect(sections.map((s) => s.href).sort()).toEqual([...pages].sort());
  });

  it("maps every route to its hub, and settings to the neutral tide", () => {
    const cases: [string, string][] = [
      ["/", "home"],
      ["/transactions", "money"],
      ["/banks", "money"],
      ["/subscriptions", "money"],
      ["/travels", "money"],
      ["/travels/42", "money"],
      ["/import", "money"],
      ["/categories", "plan"],
      ["/goals", "plan"],
      ["/predictions", "plan"],
      ["/opportunities", "plan"],
      ["/investments", "invest"],
      ["/advisor", "coach"],
      ["/settings", "neutral"],
      ["/settings/bank", "neutral"],
      ["/settings/bank/link", "neutral"],
      ["/nowhere", "neutral"],
      ["/goalsxyz", "neutral"],
    ];
    for (const [path, hub] of cases) expect(hubFor(path), path).toBe(hub);
  });

  it("keeps the links other pages and notifications use", () => {
    // Pathnames only: query strings and hashes never change the hub.
    for (const [href, hub] of [
      ["/banks#debt-plan", "money"],
      ["/investments?tab=alerts", "invest"],
      ["/transactions?review=1", "money"],
      ["/transactions?accountId=3", "money"],
      ["/advisor?tab=chat&c=12", "coach"],
    ] as const) {
      const { pathname } = new URL(href, "http://x");
      expect(hubFor(pathname), href).toBe(hub);
      expect(existsSync(pageFile(href)), href).toBe(true);
    }
  });

  it("names every hub and section in both languages", () => {
    const keys = [
      ...HUBS.map((h) => h.label),
      ...sections.flatMap((s) => [s.label, s.title, ...(s.subtitle ? [s.subtitle] : [])]),
    ];
    for (const key of keys) {
      expect(typeof lookup(en, key), key).toBe("string");
      expect(typeof lookup(es, key), key).toBe("string");
    }
  });

  it("hides Invest when investments are off", () => {
    expect(visibleHubs({ investEnabled: true })).toHaveLength(5);
    expect(visibleHubs({ investEnabled: false }).map((h) => h.id)).toEqual([
      "home",
      "money",
      "plan",
      "coach",
    ]);
  });

  it("finds a path's section and hub", () => {
    expect(sectionFor("/travels/7")?.section.href).toBe("/travels");
    expect(sectionFor("/settings")).toBeNull();
    expect(matches("/", "/")).toBe(true);
    expect(matches("/transactions", "/")).toBe(false);
  });
});
