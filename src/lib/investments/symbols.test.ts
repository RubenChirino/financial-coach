import { describe, expect, it } from "vitest";
import {
  type BuyabilityInput,
  buyability,
  isValidIsin,
  looksLeveraged,
  normalizeSymbol,
} from "./symbols";

const base: BuyabilityInput = {
  name: "iShares Core MSCI World UCITS ETF",
  vehicle: "etf",
  isUcits: true,
  domicile: "IE",
  leveraged: false,
  metadataSource: "seed",
  confirmedAt: null,
  investable: true,
  status: "active",
  exchange: "XETRA",
  lastPrice: 100,
};

describe("normalizeSymbol", () => {
  it("accepts CODE.EXCHANGE and refuses anything that could become a path or query", () => {
    expect(normalizeSymbol(" vwce.xetra ")).toBe("VWCE.XETRA");
    expect(normalizeSymbol("BRK-B.US")).toBe("BRK-B.US");
    expect(normalizeSymbol("NOVO-B.CO")).toBe("NOVO-B.CO");
    expect(normalizeSymbol("AAPL")).toBeNull();
    expect(normalizeSymbol("../v7/finance/quote")).toBeNull();
    expect(normalizeSymbol("A.US?x=1")).toBeNull();
    expect(normalizeSymbol("A B.US")).toBeNull();
  });
});

describe("isValidIsin", () => {
  it("checks the ISO 6166 check digit", () => {
    expect(isValidIsin("US0378331005")).toBe(true);
    expect(isValidIsin("IE00BK5BQT80")).toBe(true);
    expect(isValidIsin("DE000A0S9GB0")).toBe(true);
    expect(isValidIsin("US0378331006")).toBe(false);
    expect(isValidIsin("IE00BK5BQT8")).toBe(false);
  });
});

describe("looksLeveraged", () => {
  it("flags leveraged and inverse products but not short-duration bonds", () => {
    expect(looksLeveraged("WisdomTree S&P 500 3x Daily Leveraged")).toBe(true);
    expect(looksLeveraged("Xtrackers ShortDAX Daily Swap UCITS ETF")).toBe(true);
    expect(looksLeveraged("Lyxor Nasdaq-100 Daily (2x) Leveraged")).toBe(true);
    expect(looksLeveraged("iShares € Ultrashort Bond UCITS ETF")).toBe(false);
    expect(looksLeveraged("Vanguard EUR Short-Term Bond")).toBe(false);
  });
});

describe("buyability", () => {
  it("accepts an EU-listed UCITS ETF and an EU-listed ETC", () => {
    expect(buyability(base)).toBeNull();
    expect(buyability({ ...base, vehicle: "etc", isUcits: false, name: "Xetra-Gold" })).toBeNull();
  });

  it("keeps US-domiciled ETFs as stat proxies only", () => {
    const spy = {
      ...base,
      name: "SPDR S&P 500 ETF Trust",
      domicile: "US",
      isUcits: false,
      exchange: "US",
    };
    expect(buyability({ ...spy, investable: false })).toBe("not_investable");
    expect(buyability(spy)).toBe("us_fund");
  });

  it("rejects leveraged products, currencies, spot metals, indices and unconfirmed metadata", () => {
    expect(buyability({ ...base, name: "3x Daily Long" })).toBe("leveraged");
    expect(buyability({ ...base, leveraged: true })).toBe("leveraged");
    expect(buyability({ ...base, vehicle: "fx_cash" })).toBe("fx_cash");
    expect(buyability({ ...base, vehicle: "commodity", exchange: "FOREX" })).toBe("commodity");
    expect(buyability({ ...base, vehicle: "index" })).toBe("index");
    expect(buyability({ ...base, metadataSource: "ai" })).toBe("unconfirmed");
    expect(buyability({ ...base, metadataSource: "ai", confirmedAt: new Date() })).toBeNull();
    expect(buyability({ ...base, isUcits: null })).toBe("not_ucits");
    expect(buyability({ ...base, exchange: "LSE" })).toBe("not_eu_listed");
    expect(buyability({ ...base, status: "candidate" })).toBe("not_active");
  });

  it("rejects penny stocks", () => {
    expect(buyability({ ...base, vehicle: "stock", isUcits: null, lastPrice: 0.4 })).toBe("penny");
    expect(buyability({ ...base, vehicle: "stock", isUcits: null, lastPrice: 4 })).toBeNull();
  });
});
