import { describe, expect, it } from "vitest";
import { HUBS } from "@/components/shell/hubs";
import { rankMatches } from "./match";
import { SECTION_SYNONYMS, type StaticLabels, staticCommands } from "./static";

const cards = { llm: true, digest: true };
const labels: StaticLabels = {
  nav: (key) => key,
  action: (a) => a,
  actionKeywords: () => [],
  settings: (a) => a,
  settingsHub: "Settings",
  links: { bank: "Link a bank", coach: "Ask the coach", import: "Import a file" },
};

describe("staticCommands", () => {
  it("has a command for every section, each with synonyms", () => {
    const commands = staticCommands(HUBS, labels, {
      hasTour: false,
      hasData: true,
      settingsCards: cards,
    });
    for (const hub of HUBS) {
      for (const s of hub.sections) {
        expect(commands.some((c) => c.id === `section:${s.href}`)).toBe(true);
        expect(SECTION_SYNONYMS[s.href]?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });

  it("finds a section by a word in the other language", () => {
    const commands = staticCommands(HUBS, labels, {
      hasTour: false,
      hasData: true,
      settingsCards: cards,
    });
    const [first] = rankMatches("movimientos", commands, (c) => [c.label, ...c.keywords]);
    expect(first?.run).toEqual({ kind: "href", href: "/transactions" });
  });

  it("offers the tour only on a page with one, and privacy only with data", () => {
    const ids = (o: { hasTour: boolean; hasData: boolean }) =>
      staticCommands(HUBS, labels, { ...o, settingsCards: cards }).map((c) => c.id);
    expect(ids({ hasTour: false, hasData: false })).not.toContain("action:tour");
    expect(ids({ hasTour: false, hasData: false })).not.toContain("action:privacy");
    expect(ids({ hasTour: true, hasData: true })).toEqual(
      expect.arrayContaining(["action:tour", "action:privacy"]),
    );
  });

  it("offers only the Settings cards the account has", () => {
    const ids = (settingsCards: { llm: boolean; digest: boolean }) =>
      staticCommands(HUBS, labels, { hasTour: false, hasData: true, settingsCards }).map(
        (c) => c.id,
      );
    expect(ids({ llm: false, digest: false })).not.toEqual(
      expect.arrayContaining(["settings:llm"]),
    );
    expect(ids({ llm: false, digest: false })).not.toContain("settings:digest");
    expect(ids({ llm: false, digest: false })).toContain("settings:security");
    expect(ids({ llm: true, digest: true })).toEqual(
      expect.arrayContaining(["settings:llm", "settings:digest"]),
    );
  });

  it("offers People only on a local install and Backup only to its owner", () => {
    const ids = (extra: { people?: boolean; backup?: boolean }) =>
      staticCommands(HUBS, labels, {
        hasTour: false,
        hasData: true,
        settingsCards: { ...cards, ...extra },
      }).map((c) => c.id);
    expect(ids({})).not.toContain("settings:people");
    expect(ids({})).toContain("settings:backup");
    expect(ids({ people: true, backup: false })).toContain("settings:people");
    expect(ids({ people: true, backup: false })).not.toContain("settings:backup");
  });
});
