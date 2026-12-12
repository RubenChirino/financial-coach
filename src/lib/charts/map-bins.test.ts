import { describe, expect, it } from "vitest";
import { MAP_BINS, mapBins } from "./map-bins";

describe("mapBins", () => {
  it("spreads distinct values from the lightest to the darkest shade", () => {
    expect(mapBins([1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4, 5]);
    expect(mapBins([1, 100])).toEqual([1, MAP_BINS]);
  });

  it("ranks, so one big value doesn't flatten the rest", () => {
    expect(mapBins([1, 2, 50])).toEqual([1, 3, 5]);
  });

  it("gives equal values the same shade and leaves zero unshaded", () => {
    expect(mapBins([3, 3, 0, -1])).toEqual([MAP_BINS, MAP_BINS, 0, 0]);
  });
});
