import { describe, expect, it } from "vitest";
import type { InstrumentOption } from "../instruments";
import {
  instrumentMismatch,
  instrumentQueries,
  invoiceToForm,
  matchBroker,
  type PrefillContext,
  pickInstrumentMatch,
  priceFor,
  toHome,
} from "./prefill";
import type { InvoiceData } from "./schema";

const data = (over: Partial<InvoiceData> = {}): InvoiceData => ({
  side: "buy",
  instrument: { name: "NVIDIA Corp.", isin: "US67066G1040", ticker: "NVDA", exchange: "NASDAQ" },
  date: "2026-11-27",
  time: "15:32",
  timeZone: "Europe/Berlin",
  units: 10,
  price: { amount: 182.35, currency: "USD" },
  gross: { amount: 1715.43, currency: "EUR" },
  fees: { amount: 1, currency: "EUR" },
  total: { amount: 1716.43, currency: "EUR" },
  fx: null,
  broker: "Trade Republic Bank GmbH",
  ...over,
});

const NVDA = { kind: "matched", symbol: "NVDA.US", name: "NVIDIA", currency: "USD" } as const;

const ctx = (over: Partial<PrefillContext> = {}): PrefillContext => ({
  side: "buy",
  homeCurrency: "EUR",
  instrument: NVDA,
  brokers: [
    { id: 1, name: "Trade Republic", archived: false },
    { id: 2, name: "Interactive Brokers", archived: false },
  ],
  locale: "es-ES",
  timeZone: "Europe/Madrid",
  nowMs: Date.parse("2026-11-29T18:00:00Z"),
  ...over,
});

describe("invoiceToForm", () => {
  it("fills every field from a complete EUR confirmation", () => {
    const out = invoiceToForm(data(), ctx());
    expect(out.values).toEqual({
      // 15:32 in Berlin is 15:32 in Madrid (same zone rules).
      when: "2026-11-27T15:32",
      units: "10",
      price: "182,35",
      amount: "1715,43",
      includesFees: false,
      fees: "1",
      brokerId: "1",
    });
    expect(out.filled.sort()).toEqual(
      ["amount", "broker", "fees", "includesFees", "instrument", "price", "units", "when"].sort(),
    );
    expect(out.missing).toEqual([]);
    expect(out.warnings).toEqual([]);
  });

  it("writes numbers the way the person types them in their locale", () => {
    const out = invoiceToForm(data({ units: 0.12345678 }), ctx({ locale: "en-US" }));
    expect(out.values.units).toBe("0.12345678");
    expect(out.values.price).toBe("182.35");
    expect(out.values.amount).toBe("1715.43");
  });

  it("converts the execution time from the document's zone to the browser's", () => {
    const out = invoiceToForm(
      data({ time: "10:05", timeZone: "America/New_York" }),
      ctx({ timeZone: "Europe/Madrid" }),
    );
    expect(out.values.when).toBe("2026-11-27T16:05");
    expect(out.warnings).toEqual([]);
  });

  it("reads a time without a zone as local, and says so", () => {
    const out = invoiceToForm(data({ timeZone: null }), ctx());
    expect(out.values.when).toBe("2026-11-27T15:32");
    expect(out.warnings.map((w) => w.code)).toEqual(["time_zone_assumed"]);
  });

  it("puts a date without a time at noon and asks for a check", () => {
    const out = invoiceToForm(data({ time: null }), ctx());
    expect(out.values.when).toBe("2026-11-27T12:00");
    expect(out.warnings.map((w) => w.code)).toEqual(["time_missing"]);
  });

  it("refuses a date in the future", () => {
    const out = invoiceToForm(data({ date: "2026-12-05" }), ctx());
    expect(out.values.when).toBeUndefined();
    expect(out.filled).not.toContain("when");
    expect(out.warnings).toEqual([{ code: "future_date", values: { date: "2026-12-05" } }]);
  });

  it("uses the total with 'includes fees' when the gross is in another currency", () => {
    const out = invoiceToForm(data({ gross: { amount: 1823.5, currency: "USD" } }), ctx());
    expect(out.values.amount).toBe("1716,43");
    expect(out.values.includesFees).toBe(true);
  });

  it("converts with the document's own rate, either way round, and says so", () => {
    const usd = data({
      gross: { amount: 1823.5, currency: "USD" },
      total: null,
      fees: { amount: 1.06, currency: "USD" },
      fx: { from: "EUR", to: "USD", rate: 1.0632 },
    });
    const out = invoiceToForm(usd, ctx());
    expect(out.values.amount).toBe("1715,11");
    expect(out.values.fees).toBe("1");
    expect(out.values.includesFees).toBe(false);
    expect(out.warnings).toEqual([
      { code: "converted", values: { rate: "1 EUR = 1,0632 USD", currency: "EUR" } },
    ]);
    expect(
      toHome({ amount: 100, currency: "USD" }, "EUR", { from: "USD", to: "EUR", rate: 0.9 }),
    ).toEqual({ amount: 90, converted: true });
  });

  it("prefers a figure as printed over a converted one", () => {
    const out = invoiceToForm(
      data({
        gross: { amount: 1823.5, currency: "USD" },
        total: { amount: 1716.43, currency: "EUR" },
        fx: { from: "EUR", to: "USD", rate: 1.0632 },
      }),
      ctx(),
    );
    expect(out.values.amount).toBe("1716,43");
    expect(out.values.includesFees).toBe(true);
    expect(out.warnings).toEqual([]);
  });

  it("leaves foreign-currency figures empty without a rate, and shows what was read", () => {
    const out = invoiceToForm(
      data({
        gross: { amount: 1823.5, currency: "USD" },
        total: null,
        fees: { amount: 1, currency: "USD" },
      }),
      ctx({ locale: "en-US" }),
    );
    expect(out.values.amount).toBeUndefined();
    expect(out.values.fees).toBeUndefined();
    expect(out.values.includesFees).toBeUndefined();
    expect(out.warnings).toEqual([
      { code: "amount_currency", values: { amount: "$1,823.50", currency: "EUR" } },
      { code: "fees_currency", values: { fees: "$1.00", currency: "EUR" } },
    ]);
    // Units and a price are enough to record the trade: nothing is "unread".
    expect(out.missing).toEqual([]);
  });

  it("doesn't type a price quoted in another currency than the instrument's", () => {
    const out = invoiceToForm(
      data(),
      ctx({ instrument: { kind: "given", symbol: "NVD.XETRA", name: "NVIDIA", currency: "EUR" } }),
    );
    expect(out.values.price).toBeUndefined();
    expect(out.warnings.map((w) => w.code)).toEqual(["price_currency"]);
  });

  it("holds the price back until an instrument is picked", () => {
    const out = invoiceToForm(data(), ctx({ instrument: { kind: "search", query: "NVDA.US" } }));
    expect(out.values.price).toBeUndefined();
    expect(out.filled).not.toContain("instrument");
    expect(out.warnings).toEqual([{ code: "instrument_search", values: { query: "NVDA.US" } }]);
    expect(priceFor(data(), "USD", "es-ES")).toBe("182,35");
    expect(priceFor(data(), "EUR", "es-ES")).toBeNull();
  });

  it("warns when the invoice is for another instrument than the dialog's", () => {
    const given = { kind: "given", symbol: "VWCE.XETRA", name: "Vanguard FTSE All-World" } as const;
    const out = invoiceToForm(data(), ctx({ instrument: { ...given, currency: "EUR" } }));
    expect(out.warnings[0]).toEqual({
      code: "instrument_mismatch",
      values: { name: "NVIDIA Corp." },
    });
  });

  it("warns when the document is a sell and the dialog a buy", () => {
    const out = invoiceToForm(data({ side: "sell" }), ctx());
    expect(out.warnings[0]?.code).toBe("looks_like_sell");
  });

  it("names a broker it doesn't know instead of guessing", () => {
    const out = invoiceToForm(data({ broker: "Acme Brokerage" }), ctx());
    expect(out.values.brokerId).toBeUndefined();
    expect(out.warnings).toEqual([
      { code: "broker_unknown", values: { broker: "Acme Brokerage" } },
    ]);
  });

  it("picks a popular broker that isn't in the list yet, to add on save", () => {
    const out = invoiceToForm(data({ broker: "Scalable Capital GmbH" }), ctx());
    expect(out.values.brokerId).toBe("catalog:scalable-capital");
    expect(out.filled).toContain("broker");
    expect(out.warnings).toEqual([{ code: "broker_new", values: { broker: "Scalable Capital" } }]);
  });

  it("leaves the broker for the person when several of theirs fit", () => {
    const out = invoiceToForm(
      data({ broker: "Interactive Brokers Ireland Limited" }),
      ctx({
        brokers: [
          { id: 7, name: "IBKR Personal", archived: false },
          { id: 8, name: "IBKR Joint", archived: false },
        ],
      }),
    );
    // Cleared, so a broker picked before the upload isn't kept by mistake.
    expect(out.values.brokerId).toBe("");
    expect(out.filled).not.toContain("broker");
    expect(out.warnings).toEqual([
      { code: "broker_ambiguous", values: { broker: "Interactive Brokers" } },
    ]);
  });

  it("finds the person's broker under another name of the same company", () => {
    const out = invoiceToForm(
      data({ broker: "Interactive Brokers Ireland Limited" }),
      ctx({ brokers: [{ id: 7, name: "IBKR", archived: false }] }),
    );
    expect(out.values.brokerId).toBe("7");
    expect(out.warnings).toEqual([]);
  });

  it("lists what the document didn't show", () => {
    const out = invoiceToForm(
      data({ date: null, fees: null, broker: null, gross: null, total: null, price: null }),
      ctx({ instrument: { kind: "none" } }),
    );
    expect(out.missing).toEqual(["instrument", "when", "price", "amount", "fees", "broker"]);
    expect(out.values).toEqual({ units: "10" });
  });
});

describe("matchBroker", () => {
  const brokers = [
    { id: 1, name: "Trade Republic", archived: false },
    { id: 2, name: "Interactive Brokers", archived: false },
    { id: 3, name: "DEGIRO", archived: true },
    { id: 4, name: "MyInvestor", archived: false },
  ];

  it("matches loosely, ignoring case, accents and legal suffixes", () => {
    expect(matchBroker("TRADE REPUBLIC BANK GMBH", brokers)?.id).toBe(1);
    expect(matchBroker("Interactive Brokers Ireland Ltd", brokers)?.id).toBe(2);
    expect(matchBroker("myinvestor", brokers)?.id).toBe(4);
  });

  it("skips archived brokers and ambiguous or unknown names", () => {
    expect(matchBroker("DEGIRO", brokers)).toBeNull();
    expect(matchBroker("Bank", brokers)).toBeNull();
    expect(matchBroker("Revolut", brokers)).toBeNull();
  });
});

const option = (over: Partial<InstrumentOption>): InstrumentOption => ({
  listingId: null,
  symbol: "NVDA.US",
  name: "NVIDIA Corporation",
  isin: "US67066G1040",
  exchange: "US",
  currency: "USD",
  vehicle: "stock",
  status: null,
  ...over,
});

describe("pickInstrumentMatch", () => {
  const inv = data().instrument;

  it("prefers an ISIN match, stored and in the price currency", () => {
    const options = [
      option({ symbol: "NVD.XETRA", currency: "EUR", listingId: 7 }),
      option({ symbol: "NVDA.US" }),
      option({ symbol: "NVDA.US", listingId: 9 }),
    ];
    expect(pickInstrumentMatch(options, inv, "USD")?.listingId).toBe(9);
    expect(pickInstrumentMatch(options, inv, "EUR")?.symbol).toBe("NVD.XETRA");
  });

  it("takes a ticker match only when it is the only one", () => {
    const noIsin = { ...inv, isin: null };
    const one = [option({ isin: null }), option({ symbol: "AMD.US", isin: null })];
    expect(pickInstrumentMatch(one, noIsin, "USD")?.symbol).toBe("NVDA.US");
    const two = [
      option({ isin: null, symbol: "NVDA.US" }),
      option({ isin: null, symbol: "NVDA.MX", currency: "MXN" }),
    ];
    expect(pickInstrumentMatch(two, noIsin, null)).toBeNull();
    expect(pickInstrumentMatch(two, noIsin, "USD")?.symbol).toBe("NVDA.US");
  });

  it("finds nothing without an ISIN or ticker match", () => {
    expect(
      pickInstrumentMatch([option({ symbol: "VWCE.XETRA", isin: null })], inv, "USD"),
    ).toBeNull();
  });

  it("rejects a ticker match whose ISIN contradicts the invoice's", () => {
    expect(pickInstrumentMatch([option({ isin: "IE00BK5BQT80" })], inv, "USD")).toBeNull();
  });
});

describe("instrument helpers", () => {
  it("searches by ISIN, then ticker, then name", () => {
    expect(instrumentQueries(data().instrument)).toEqual(["US67066G1040", "NVDA", "NVIDIA Corp."]);
    expect(instrumentQueries({ name: null, isin: null, ticker: null, exchange: null })).toEqual([]);
  });

  it("only flags a mismatch when ticker and name both disagree", () => {
    const inv = data().instrument;
    expect(instrumentMismatch({ symbol: "NVDA.US", name: "Anything" }, inv)).toBe(false);
    expect(instrumentMismatch({ symbol: "NVD.XETRA", name: "NVIDIA Corporation" }, inv)).toBe(
      false,
    );
    expect(instrumentMismatch({ symbol: "AAPL.US", name: "Apple Inc." }, inv)).toBe(true);
  });
});
