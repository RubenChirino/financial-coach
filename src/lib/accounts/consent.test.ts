import { describe, expect, it } from "vitest";
import { knownConsentExpiry } from "./consent";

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
