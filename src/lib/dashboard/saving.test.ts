import { describe, expect, it } from "vitest";
import { savedThisMonth } from "./saving";

describe("savedThisMonth", () => {
  it("is the month's net when every amount was converted", () => {
    expect(savedThisMonth({ netCents: 8_400, unconverted: [] })).toBe(8_400);
    expect(savedThisMonth({ netCents: -2_000, unconverted: [] })).toBe(-2_000);
  });

  it("is unknown while a currency has no exchange rate", () => {
    expect(savedThisMonth({ netCents: 100_000, unconverted: ["GBP"] })).toBeNull();
  });
});
