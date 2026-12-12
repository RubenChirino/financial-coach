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
});
