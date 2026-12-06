import { describe, expect, it } from "vitest";
import {
  BROKER_CATALOG,
  catalogBroker,
  estimateOrderFee,
  type FeeModel,
  matchCatalog,
} from "./broker-catalog";

describe("BROKER_CATALOG", () => {
  it("has unique keys and names that match themselves", () => {
    const keys = BROKER_CATALOG.map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const b of BROKER_CATALOG) {
      expect(matchCatalog(b.name)?.key).toBe(b.key);
      for (const alias of b.aliases) expect(matchCatalog(alias)?.key, alias).toBe(b.key);
      expect(b.pricingUrl.startsWith("https://")).toBe(true);
      expect(b.currency).toMatch(/^[A-Z]{3}$/);
    }
  });
});

describe("matchCatalog", () => {
  it("matches names as invoices and people write them", () => {
    expect(matchCatalog("TRADE REPUBLIC BANK GMBH")?.key).toBe("trade-republic");
    expect(matchCatalog("Interactive Brokers Ireland Limited")?.key).toBe("interactive-brokers");
    expect(matchCatalog("ibkr")?.key).toBe("interactive-brokers");
    expect(matchCatalog("Revolut Securities Europe UAB")?.key).toBe("revolut");
    expect(matchCatalog("flatexDEGIRO Bank AG")?.key).toBe("degiro");
    expect(matchCatalog("Trading212")?.key).toBe("trading-212");
    expect(catalogBroker("xtb")?.name).toBe("XTB");
    // Short names followed by a legal form.
    expect(matchCatalog("XTB S.A.")?.key).toBe("xtb");
    expect(matchCatalog("ING N.V.")?.key).toBe("ing");
  });

  it("refuses unknown, too short or ambiguous names", () => {
    expect(matchCatalog("Acme Brokerage")).toBeNull();
    expect(matchCatalog("x")).toBeNull();
    expect(matchCatalog("Bank")).toBeNull();
    expect(matchCatalog("Capital")).toBeNull();
  });
});

describe("estimateOrderFee", () => {
  const model = (over: Partial<FeeModel>): FeeModel => ({
    fixed: 0,
    pct: 0,
    min: null,
    max: null,
    freeFrom: null,
    fxPct: 0,
    ...over,
  });

  it("charges a flat fee", () => {
    expect(estimateOrderFee(model({ fixed: 1 }), 50_000, false)).toBe(100);
  });

  it("applies a percentage with its floor and cap", () => {
    expect(estimateOrderFee(model({ pct: 0.25, min: 1 }), 10_000, false)).toBe(100);
    expect(estimateOrderFee(model({ pct: 0.25, min: 1 }), 100_000, false)).toBe(250);
    expect(estimateOrderFee(model({ pct: 0.1, max: 1 }), 500_000, false)).toBe(100);
  });

  it("waives the fee from a threshold", () => {
    const scalable = model({ fixed: 0.99, freeFrom: 250 });
    expect(estimateOrderFee(scalable, 20_000, false)).toBe(99);
    expect(estimateOrderFee(scalable, 25_000, false)).toBe(0);
  });

  it("adds currency conversion only for foreign instruments", () => {
    const t212 = model({ fxPct: 0.15 });
    expect(estimateOrderFee(t212, 100_000, false)).toBe(0);
    expect(estimateOrderFee(t212, 100_000, true)).toBe(150);
  });

  it("doesn't apply a floor to a free order", () => {
    expect(estimateOrderFee(model({ min: 1 }), 100_000, false)).toBe(0);
  });
});
