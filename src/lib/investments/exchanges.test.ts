import { describe, expect, it } from "vitest";
import {
  isSessionOpen,
  localParts,
  quoteStands,
  snapToSession,
  weekdayOnOrAfter,
  zonedToUtc,
} from "./exchanges";

const iso = (ms: number) => new Date(ms).toISOString();

describe("timezone helpers", () => {
  it("converts wall-clock time to UTC on both sides of a DST change", () => {
    // Berlin is UTC+1 in winter, UTC+2 in summer.
    expect(iso(zonedToUtc("2026-01-15", "09:00", "Europe/Berlin"))).toBe(
      "2026-01-15T08:00:00.000Z",
    );
    expect(iso(zonedToUtc("2026-07-15", "09:00", "Europe/Berlin"))).toBe(
      "2026-07-15T07:00:00.000Z",
    );
    expect(iso(zonedToUtc("2026-07-15", "09:30", "America/New_York"))).toBe(
      "2026-07-15T13:30:00.000Z",
    );
  });

  it("reads local day, minutes and weekday", () => {
    const p = localParts(Date.parse("2026-11-27T23:30:00Z"), "Europe/Madrid");
    expect(p).toMatchObject({ day: "2026-11-28", minutes: 30, weekday: 6 });
  });

  it("finds the next weekday", () => {
    expect(weekdayOnOrAfter("2026-11-28")).toBe("2026-11-30");
    expect(weekdayOnOrAfter("2026-11-27")).toBe("2026-11-27");
  });
});

describe("snapToSession", () => {
  it("keeps an instant inside the session", () => {
    const at = Date.parse("2026-11-26T10:00:00Z"); // Thu 11:00 Berlin
    expect(snapToSession("XETRA", at)).toEqual({ atMs: at, day: "2026-11-26", snapped: false });
    expect(isSessionOpen("XETRA", at)).toBe(true);
  });

  it("moves an early-morning order to that day's open", () => {
    const s = snapToSession("XETRA", Date.parse("2026-11-26T06:00:00Z"));
    expect(s).toMatchObject({ day: "2026-11-26", snapped: true });
    expect(iso(s.atMs)).toBe("2026-11-26T08:00:00.000Z");
  });

  it("moves an after-close or weekend order to the next weekday's open", () => {
    const evening = snapToSession("US", Date.parse("2026-11-27T22:00:00Z")); // Fri 17:00 NY
    expect(evening.day).toBe("2026-11-30");
    expect(iso(evening.atMs)).toBe("2026-11-30T14:30:00.000Z");
    const sunday = snapToSession("XETRA", Date.parse("2026-11-29T12:00:00Z"));
    expect(sunday.day).toBe("2026-11-30");
  });

  it("leaves exchanges without session hours alone", () => {
    const at = Date.parse("2026-11-29T12:00:00Z");
    expect(snapToSession("INDX", at)).toEqual({ atMs: at, day: "2026-11-29", snapped: false });
    expect(snapToSession("UNKNOWN", at).snapped).toBe(false);
  });
});

describe("quoteStands", () => {
  it.each([
    ["with no close", "2026-11-20", null, true],
    ["newer than the close", "2026-11-26", "2026-11-25", true],
    ["from today, next to today's close", "2026-11-27", "2026-11-27", true],
    ["from an earlier day that has closed", "2026-11-26", "2026-11-26", false],
    ["older than the close", "2026-11-25", "2026-11-26", false],
  ])("a quote %s", (_, quoteDay, closeDay, stands) => {
    expect(quoteStands(quoteDay, closeDay, "2026-11-27")).toBe(stands);
  });
});
