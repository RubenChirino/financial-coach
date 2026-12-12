import { describe, expect, it } from "vitest";
import { rebuildRequest } from "./rebuild-request";

describe("rebuildRequest", () => {
  it("names the series while the list is small", () => {
    expect(rebuildRequest(["netflix|EUR|out", "gym|EUR|out"])).toEqual([
      "netflix|EUR|out",
      "gym|EUR|out",
    ]);
  });

  it("asks for every kept series once the list would be too big to send", () => {
    const many = Array.from(
      { length: 12_000 },
      (_, i) => `merchant-${i}-${"x".repeat(180)}|EUR|out`,
    );
    expect(rebuildRequest(many)).toBe("kept");
  });
});
