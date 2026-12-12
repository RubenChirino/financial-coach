import { afterEach, describe, expect, it, vi } from "vitest";
import { SEARCH_HANDOFF_MS, transactionSearch } from "./search-box";

describe("transactionSearch", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hands a term over once", () => {
    transactionSearch.send("luna");
    expect(transactionSearch.take()).toBe("luna");
    expect(transactionSearch.take()).toBeNull();
  });

  it("drops a term nobody took in time", () => {
    vi.useFakeTimers();
    transactionSearch.send("luna");
    vi.advanceTimersByTime(SEARCH_HANDOFF_MS + 1);
    expect(transactionSearch.take()).toBeNull();
  });
});
