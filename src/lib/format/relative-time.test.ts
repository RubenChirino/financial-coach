import { describe, expect, it } from "vitest";
import { timeAgo } from "./relative-time";

describe("timeAgo", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const ago = (minutes: number, locale = "en-GB") =>
    timeAgo(new Date(now.getTime() - minutes * 60_000), locale, now);

  it("picks the largest whole unit", () => {
    expect([ago(0), ago(5), ago(125), ago(60 * 24), ago(60 * 24 * 3)]).toEqual([
      "now",
      "5 min ago",
      "2 hr ago",
      "yesterday",
      "3 days ago",
    ]);
  });

  it("uses the user's language, and never a time to come", () => {
    expect(ago(125, "es-ES")).toBe("hace 2 h");
    expect(ago(-3)).toBe("now");
  });
});
