import { describe, expect, it } from "vitest";
import {
  fromLocalInput,
  instantForDay,
  parseCents,
  parseDecimal,
  toInputNumber,
  toLocalDay,
  toLocalInput,
} from "./input";

describe("parseDecimal", () => {
  it.each([
    ["12", 12],
    ["12.5", 12.5],
    ["12,5", 12.5],
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["1.234.567", 1234567],
    ["1,234,567", 1234567],
    [" 0,0001 ", 0.0001],
    [".5", 0.5],
    ["5.", 5],
    ["1 234,5", 1234.5],
  ])("reads %s as %d", (raw, expected) => {
    expect(parseDecimal(raw)).toBeCloseTo(expected, 10);
  });

  it.each(["", "  ", "abc", "-5", "1.2,3.4", "1e5", "12,5€"])("rejects %j", (raw) => {
    expect(parseDecimal(raw)).toBeUndefined();
  });
});

describe("parseCents", () => {
  it("rounds to the cent, half up", () => {
    expect(parseCents("10")).toBe(1000);
    expect(parseCents("0,1")).toBe(10);
    expect(parseCents("1.005")).toBe(101);
    expect(parseCents("19,99")).toBe(1999);
    expect(parseCents("x")).toBeUndefined();
  });
});

describe("local input values", () => {
  it("round-trips an instant to the minute", () => {
    const ms = Date.UTC(2026, 10, 28, 14, 35);
    expect(fromLocalInput(toLocalInput(ms))).toBe(ms);
  });

  it("reads a bare day as noon local time", () => {
    const ms = fromLocalInput("2026-03-10") as number;
    expect(toLocalDay(ms)).toBe("2026-03-10");
    expect(new Date(ms).getHours()).toBe(12);
  });

  it("rejects malformed values", () => {
    expect(fromLocalInput("")).toBeNull();
    expect(fromLocalInput("28/11/2026")).toBeNull();
  });
});

describe("instantForDay", () => {
  const noon = (day: string) => new Date(`${day}T12:00`).getTime();

  it("stores a past day at noon local time", () => {
    const now = new Date("2026-11-29T00:50").getTime();
    expect(instantForDay("2026-11-27", now)).toBe(noon("2026-11-27"));
  });

  it("stores today before noon as now, so today is never in the future", () => {
    const now = new Date("2026-11-29T00:50").getTime();
    expect(instantForDay("2026-11-29", now)).toBe(now);
  });

  it("stores today after noon at noon", () => {
    const now = new Date("2026-11-29T18:00").getTime();
    expect(instantForDay("2026-11-29", now)).toBe(noon("2026-11-29"));
  });

  it("leaves a future day in the future for the server to refuse", () => {
    const now = new Date("2026-11-29T00:50").getTime();
    expect(instantForDay("2026-11-30", now)).toBe(noon("2026-11-30"));
  });

  it("rejects anything but a bare day", () => {
    expect(instantForDay("2026-11-29T10:00")).toBeNull();
    expect(instantForDay("")).toBeNull();
  });
});

describe("toInputNumber", () => {
  it("uses the locale's decimal mark without grouping or trailing zeros", () => {
    expect(toInputNumber(1205, 2, "es-ES")).toBe("1205");
    expect(toInputNumber(1205.5, 2, "es-ES")).toBe("1205,5");
    expect(toInputNumber(12345.67, 2, "en-GB")).toBe("12345.67");
    expect(toInputNumber(0.00000001, 8, "es-ES")).toBe("0,00000001");
  });

  it.each([1205.5, 0.12345678, 1e-8, 98765.4321])("reads %d back exactly", (n) => {
    expect(parseDecimal(toInputNumber(n, 8, "es-ES"))).toBe(n);
    expect(parseDecimal(toInputNumber(n, 8, "en-GB"))).toBe(n);
  });
});
