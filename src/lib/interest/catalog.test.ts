import { describe, expect, it } from "vitest";
import { isAccountCurrency } from "@/lib/currency/codes";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import {
  catalogEntry,
  catalogFor,
  INTEREST_CATALOG,
  INTEREST_CATALOG_AS_OF,
  suggestFor,
} from "./catalog";

describe("the interest catalog", () => {
  it("has unique keys, real currencies, sane rates and the bank's own https page", () => {
    const keys = INTEREST_CATALOG.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const e of INTEREST_CATALOG) {
      expect(isAccountCurrency(e.currency)).toBe(true);
      expect(e.currency).toBe(e.currency.toUpperCase());
      expect(Number.isInteger(e.rateBps)).toBe(true);
      // 0 only for an account the bank's own page says pays nothing.
      expect(e.rateBps).toBeGreaterThanOrEqual(0);
      expect(e.rateBps).toBeLessThanOrEqual(2_000);
      expect(new URL(e.sourceUrl).protocol).toBe("https:");
      expect(e.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.checkedOn <= INTEREST_CATALOG_AS_OF).toBe(true);
    }
  });

  it("names every product in both languages", () => {
    for (const { key } of INTEREST_CATALOG) {
      expect(en.bank.interest.product).toHaveProperty([key]);
      expect(es.bank.interest.product).toHaveProperty([key]);
    }
  });

  it("offers only the account's currency, grouped by bank", () => {
    const usd = catalogFor("usd");
    expect(usd.map((g) => g.bank)).toEqual(["Wise", "MyInvestor", "Bank of America"]);
    expect(usd.flatMap((g) => g.entries.map((e) => e.key))).toEqual([
      "wise-usd",
      "myinvestor-usd",
      "bank-of-america-advantage",
    ]);
    const eur = catalogFor("EUR");
    expect(eur.every((g) => g.entries.every((e) => e.currency === "EUR"))).toBe(true);
    expect(new Set(eur.map((g) => g.bank)).size).toBe(eur.length);
    expect(catalogFor("JPY")).toEqual([]);
  });

  it("finds an entry by key, and nothing for an unknown one", () => {
    expect(catalogEntry("wise-usd")?.rateBps).toBe(366);
    expect(catalogEntry("nope")).toBeNull();
    expect(catalogEntry(null)).toBeNull();
  });

  it("suggests a linked bank's entry by its institution name, in the account's currency", () => {
    expect(suggestFor("Wise", "USD")?.key).toBe("wise-usd");
    expect(suggestFor("bunq B.V.", "EUR")?.key).toBe("bunq-bonus");
    expect(suggestFor("TRADE REPUBLIC BANK GMBH", "EUR")?.key).toBe("trade-republic-new");
    expect(suggestFor("N26 Bank", "EUR")?.key).toBe("n26-standard");
    // A name that only contains the letters isn't the bank.
    expect(suggestFor("Otherwise Bank", "EUR")).toBeNull();
    expect(suggestFor("Wise", "JPY")).toBeNull();
    expect(suggestFor("Revolut Bank UAB", "EUR")?.key).toBe("revolut-standard");
    expect(suggestFor("MyInvestor Banco", "EUR")?.key).toBe("myinvestor-new");
    expect(suggestFor("Banco Santander", "EUR")?.rateBps).toBe(0);
    expect(suggestFor("Bank of America, N.A.", "USD")?.key).toBe("bank-of-america-advantage");
    expect(suggestFor("Openbank", "EUR")).toBeNull();
  });
});
