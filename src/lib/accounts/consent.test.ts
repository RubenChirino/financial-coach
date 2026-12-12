import { describe, expect, it } from "vitest";
import { consentLeft, consentNotice, knownConsentExpiry } from "./consent";

describe("knownConsentExpiry", () => {
  const date = new Date("2027-01-01T00:00:00Z");

  it("keeps a stored date the provider gave", () => {
    expect(knownConsentExpiry("demo", date)).toBe(date);
    expect(knownConsentExpiry("truelayer", date)).toBe(date);
  });

  it("is unknown when nothing is stored, or the date is only our estimate", () => {
    expect(knownConsentExpiry("demo", null)).toBeNull();
    expect(knownConsentExpiry("gocardless", date)).toBeNull();
  });
});

describe("consentNotice", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const on = (iso: string, status = "linked") => consentNotice(new Date(iso), status, now, "UTC");

  it("says nothing while the end is far off or unknown", () => {
    expect(on("2027-02-01T00:00:00Z")).toBeNull();
    expect(consentNotice(null, "linked", now)).toBeNull();
  });

  it("warns in the last two weeks, down to the last day", () => {
    expect(on("2026-12-25T12:00:00Z")).toEqual({ state: "soon", days: 14 });
    expect(on("2026-12-11T18:00:00Z")).toEqual({ state: "soon", days: 0 });
  });

  it("counts calendar days: early tomorrow is tomorrow, not today", () => {
    expect(on("2026-12-12T06:00:00Z")).toEqual({ state: "soon", days: 1 });
    const late = new Date("2026-12-11T23:00:00Z");
    expect(consentNotice(new Date("2026-12-12T01:00:00Z"), "linked", late, "UTC")).toEqual({
      state: "soon",
      days: 1,
    });
    // The same instants in Madrid (UTC+1) are both on December 12.
    expect(
      consentNotice(new Date("2026-12-12T01:00:00Z"), "linked", late, "Europe/Madrid"),
    ).toEqual({ state: "soon", days: 0 });
  });

  it("reports an ended one, by its date or by the bank's own word", () => {
    expect(on("2026-12-11T11:00:00Z")).toEqual({ state: "expired" });
    expect(consentNotice(null, "expired", now)).toEqual({ state: "expired" });
  });
});

describe("consentLeft", () => {
  const linked = new Date("2026-09-01T10:00:00Z");
  const ends = new Date("2026-12-30T10:00:00Z");

  it("is the share of the consent still to run, and its calendar days", () => {
    const left = consentLeft(linked, ends, new Date("2026-12-20T10:00:00Z"), "UTC");
    expect(left?.days).toBe(10);
    expect(left?.share).toBeCloseTo(10 / 120, 5);
  });

  it("is empty once the consent has ended, and unknown without an end", () => {
    expect(consentLeft(linked, ends, new Date("2027-01-02T00:00:00Z"), "UTC")).toEqual({
      share: 0,
      days: 0,
    });
    expect(consentLeft(linked, null)).toBeNull();
  });
});
