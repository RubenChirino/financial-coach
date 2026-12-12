import { describe, expect, it } from "vitest";
import { transactionSearch } from "./search-box";

describe("transactionSearch", () => {
  it("hands a term over once", () => {
    transactionSearch.send("luna");
    expect(transactionSearch.take()).toBe("luna");
    expect(transactionSearch.take()).toBeNull();
  });

  it("waits for its navigation, however slow, and is dropped when it goes elsewhere", () => {
    transactionSearch.send("luna");
    transactionSearch.arrived("/transactions");
    expect(transactionSearch.take()).toBe("luna");

    transactionSearch.send("luna");
    transactionSearch.arrived("/goals");
    expect(transactionSearch.take()).toBeNull();
  });

  it("marks a reveal, once, and only for the term it came with", () => {
    transactionSearch.reveal();
    expect(transactionSearch.takeReveal()).toBe(true);
    expect(transactionSearch.take()).toBe("");
    expect(transactionSearch.takeReveal()).toBe(false);
    transactionSearch.reveal();
    transactionSearch.send("luna");
    expect(transactionSearch.takeReveal()).toBe(false);
    expect(transactionSearch.take()).toBe("luna");
  });
});
