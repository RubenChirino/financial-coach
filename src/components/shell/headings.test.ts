import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { HEADING_KEYS, headingFor } from "./headings";

const lookup = (messages: unknown, key: string): unknown =>
  key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], messages);

describe("headingFor", () => {
  it("gives the dashboard a greeting with data and an explanation without", () => {
    expect(headingFor("/", true)).toEqual({
      title: "dashboard.title",
      subtitle: "dashboard.subtitleGreeting",
      inShell: true,
    });
    expect(headingFor("/", false).subtitle).toBe("dashboard.subtitle");
  });

  it("matches a section and its sub-routes, but not a longer name", () => {
    expect(headingFor("/goals", true).title).toBe("goals.title");
    expect(headingFor("/predictions/anything", true).title).toBe("predictions.title");
    expect(headingFor("/investments", true).title).toBe("investments.title");
    expect(headingFor("/goalsxyz", true).title).toBe("app.name");
  });

  it("gives every section its own title, and other pages the app name", () => {
    expect(headingFor("/transactions", true).title).toBe("transactions.title");
    expect(headingFor("/travels", true).title).toBe("travels.title");
    for (const path of ["/settings", "/settings/bank", "/nowhere"]) {
      expect(headingFor(path, true)).toEqual({
        title: "app.name",
        subtitle: "app.tagline",
        inShell: false,
      });
    }
  });

  it("renders the h1 in the shell only for pages without their own", () => {
    const inShell = [
      "/",
      "/goals",
      "/investments",
      "/transactions",
      "/banks",
      "/subscriptions",
      "/travels",
      "/import",
      "/categories",
      "/predictions",
      "/opportunities",
    ];
    for (const path of inShell) expect(headingFor(path, true).inShell, path).toBe(true);
    for (const path of ["/advisor"]) {
      expect(headingFor(path, true).inShell, path).toBe(false);
    }
  });

  it("lists every key it can return, and they exist in both languages", () => {
    expect(HEADING_KEYS.filter((k) => k.startsWith("dashboard.")).sort()).toEqual([
      "dashboard.subtitle",
      "dashboard.subtitleGreeting",
      "dashboard.title",
    ]);
    for (const key of HEADING_KEYS) {
      expect(typeof lookup(en, key), key).toBe("string");
      expect(typeof lookup(es, key), key).toBe("string");
    }
  });
});
