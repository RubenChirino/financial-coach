import { describe, expect, it } from "vitest";
import { assetGroupOf, type GroupableHolding, type GroupableLot, groupHoldings } from "./grouping";

const lot = (over: Partial<GroupableLot>): GroupableLot => ({
  brokerId: 1,
  brokerName: "Alpha",
  unitsE8: 100_000_000,
  costCents: 1_000,
  valueCents: 1_200,
  fromRecommendation: false,
  ...over,
});

const etf: GroupableHolding = {
  key: "1:sole",
  vehicle: "etf",
  lots: [
    lot({}),
    lot({ brokerId: 2, brokerName: "Beta", fromRecommendation: true, valueCents: 2_400 }),
  ],
};
const stock: GroupableHolding = {
  key: "2:sole",
  vehicle: "stock",
  lots: [lot({ brokerId: null, brokerName: null, valueCents: 600 })],
};
const gold: GroupableHolding = {
  key: "3:sole",
  vehicle: "commodity",
  lots: [lot({ valueCents: null })],
};

describe("groupHoldings", () => {
  it("splits a holding across its brokers, with no broker last", () => {
    const groups = groupHoldings([etf, stock], "broker");
    expect(groups.map((g) => [g.key, g.name, g.valueCents])).toEqual([
      ["broker:2", "Beta", 2_400],
      ["broker:1", "Alpha", 1_200],
      ["broker:none", null, 600],
    ]);
    expect(groups[0]?.items[0]?.holding).toBe(etf);
    expect(groups[0]?.share).toBeCloseTo(2_400 / 4_200, 10);
  });

  it("groups by asset type", () => {
    const groups = groupHoldings([etf, stock, gold], "asset");
    expect(groups.map((g) => g.key)).toEqual(["funds", "commodities", "stocks"]);
    // Gold has no price: its group has no value or share, and sorts by cost.
    const commodities = groups.find((g) => g.key === "commodities");
    expect(commodities?.valueCents).toBe(null);
    expect(commodities?.share).toBe(null);
  });

  it("separates the robo-advisor's buys from the user's own", () => {
    const groups = groupHoldings([etf, stock], "robo");
    expect(groups.map((g) => [g.key, g.costCents, g.valueCents])).toEqual([
      ["robo", 1_000, 2_400],
      ["self", 2_000, 1_800],
    ]);
  });
});

describe("group shares", () => {
  it("counts priced lots of an incomplete group in the denominator", () => {
    const stocks: GroupableHolding = {
      key: "4:sole",
      vehicle: "stock",
      lots: [lot({ valueCents: 100 }), lot({ valueCents: null })],
    };
    const funds: GroupableHolding = {
      key: "5:sole",
      vehicle: "etf",
      lots: [lot({ valueCents: 100 })],
    };
    const groups = groupHoldings([stocks, funds], "asset");
    expect(groups.find((g) => g.key === "funds")?.share).toBe(0.5);
    expect(groups.find((g) => g.key === "stocks")).toMatchObject({ valueCents: null, share: null });
  });
});

describe("assetGroupOf", () => {
  it("maps every vehicle", () => {
    expect(assetGroupOf("index_fund")).toBe("funds");
    expect(assetGroupOf("etc")).toBe("commodities");
    expect(assetGroupOf("money_market_fund")).toBe("cash");
    expect(assetGroupOf("index")).toBe("other");
  });
});
