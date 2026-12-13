import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {} }));
const { currentPrice } = await import("./inputs");

describe("currentPrice", () => {
  const quote = { price: 100, at: new Date("2026-11-25T19:00:00Z") };
  const close = { day: "2026-11-25", close: 105 };
  const at = (now: string) =>
    currentPrice(quote, close, { timezone: "America/New_York", now: Date.parse(now) });

  it("keeps the quote until the day is over on the exchange, not in UTC", () => {
    expect(at("2026-11-26T00:30:00Z")).toEqual({ price: 100, day: "2026-11-25" });
    expect(at("2026-11-26T05:30:00Z")).toEqual({ price: 105, day: "2026-11-25" });
  });

  it("keeps a quote newer than the close, and takes whichever there is", () => {
    const clock = { timezone: "America/New_York", now: Date.parse("2026-11-27T12:00:00Z") };
    expect(currentPrice(quote, { day: "2026-11-24", close: 99 }, clock).price).toBe(100);
    expect(currentPrice(quote, undefined, clock).price).toBe(100);
    expect(currentPrice({ price: null, at: null }, close, clock).price).toBe(105);
    expect(currentPrice({ price: null, at: null }, undefined, clock)).toEqual({
      price: null,
      day: null,
    });
  });
});
