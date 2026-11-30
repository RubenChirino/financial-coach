import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ANTHROPIC_SCHEMA_LIMITS,
  InvoiceAnswerSchema,
  looksLikeTrade,
  normalizeInvoice,
} from "./schema";

const answer = {
  isTradeConfirmation: true,
  side: "buy",
  instrumentName: "NVIDIA Corp.",
  isin: "US67066G1040",
  ticker: "NVDA",
  exchange: "NASDAQ",
  tradeDate: "2026-11-27",
  tradeTime: "15:32",
  timeZone: "Europe/Berlin",
  units: 10,
  price: 182.35,
  priceCurrency: "USD",
  grossAmount: 1823.5,
  grossCurrency: "USD",
  fees: 1,
  feesCurrency: "EUR",
  totalAmount: 1716.43,
  totalCurrency: "EUR",
  fxRate: 1.0632,
  fxFrom: "EUR",
  fxTo: "USD",
  broker: "Trade Republic Bank GmbH",
};

/** The model's "nothing shown" answer: "" for text, null for numbers. */
const emptyAnswer = Object.fromEntries(
  Object.entries(answer).map(([k, v]) => [
    k,
    k === "isTradeConfirmation"
      ? false
      : k === "side"
        ? "unknown"
        : typeof v === "number"
          ? null
          : "",
  ]),
);

describe("InvoiceAnswerSchema", () => {
  it("accepts a full answer and an empty one", () => {
    expect(InvoiceAnswerSchema.safeParse(answer).success).toBe(true);
    expect(InvoiceAnswerSchema.safeParse(emptyAnswer).success).toBe(true);
  });

  it("stays within Anthropic's limits for a strict schema", () => {
    // Over them, Claude refuses the request with a 400 and the upload fails.
    const json = z.toJSONSchema(InvoiceAnswerSchema, { target: "draft-7" }) as {
      properties: Record<string, { type?: unknown; anyOf?: unknown }>;
      required?: string[];
    };
    const props = Object.entries(json.properties);
    const unions = props.filter(([, p]) => Array.isArray(p.type) || p.anyOf !== undefined);
    const optional = props.filter(([k]) => !json.required?.includes(k));
    expect(unions.length).toBeLessThanOrEqual(ANTHROPIC_SCHEMA_LIMITS.unionProperties);
    expect(optional.length).toBeLessThanOrEqual(ANTHROPIC_SCHEMA_LIMITS.optionalProperties);
  });
});

describe("normalizeInvoice", () => {
  it("keeps every valid field", () => {
    expect(normalizeInvoice(answer)).toEqual({
      side: "buy",
      instrument: {
        name: "NVIDIA Corp.",
        isin: "US67066G1040",
        ticker: "NVDA",
        exchange: "NASDAQ",
      },
      date: "2026-11-27",
      time: "15:32",
      timeZone: "Europe/Berlin",
      units: 10,
      price: { amount: 182.35, currency: "USD" },
      gross: { amount: 1823.5, currency: "USD" },
      fees: { amount: 1, currency: "EUR" },
      total: { amount: 1716.43, currency: "EUR" },
      fx: { from: "EUR", to: "USD", rate: 1.0632 },
      broker: "Trade Republic Bank GmbH",
    });
  });

  it("drops each invalid field on its own and keeps the rest", () => {
    const data = normalizeInvoice({
      ...answer,
      isin: "US67066G1041", // bad check digit
      tradeDate: "27.11.2026",
      tradeTime: "25:00",
      timeZone: "Mars/Olympus",
      units: -3,
      priceCurrency: "dollars",
      fees: 1,
      feesCurrency: null, // an amount without a currency is not money
      fxTo: "EUR", // same as fxFrom
    });
    expect(data.instrument.isin).toBeNull();
    expect(data.date).toBeNull();
    expect(data.time).toBeNull();
    expect(data.timeZone).toBeNull();
    expect(data.units).toBeNull();
    expect(data.price).toBeNull();
    expect(data.fees).toBeNull();
    expect(data.fx).toBeNull();
    expect(data.instrument.ticker).toBe("NVDA");
    expect(data.gross).toEqual({ amount: 1823.5, currency: "USD" });
  });

  it("tidies what models commonly return", () => {
    const data = normalizeInvoice({
      ...answer,
      isin: "us 6706 6G10 40",
      ticker: "nvda.us",
      tradeTime: "9.05",
      priceCurrency: "$",
      grossCurrency: " eur ",
      feesCurrency: "€",
      fees: 0,
    });
    expect(data.instrument.isin).toBe("US67066G1040");
    expect(data.instrument.ticker).toBe("NVDA");
    expect(data.time).toBe("09:05");
    expect(data.price?.currency).toBe("USD");
    expect(data.gross?.currency).toBe("EUR");
    expect(data.fees).toEqual({ amount: 0, currency: "EUR" });
  });

  it("rejects impossible dates and dates before 1990", () => {
    expect(normalizeInvoice({ ...answer, tradeDate: "2026-02-30" }).date).toBeNull();
    expect(normalizeInvoice({ ...answer, tradeDate: "1985-06-01" }).date).toBeNull();
  });

  it("reads a malformed answer as far as it goes", () => {
    expect(normalizeInvoice(null).units).toBeNull();
    expect(normalizeInvoice({ units: "10", price: 5 }).units).toBeNull();
    expect(normalizeInvoice({ units: 10 }).units).toBe(10);
  });
});

describe("looksLikeTrade", () => {
  it("needs figures to fill a trade with", () => {
    const none = { ...answer, units: null, price: null, grossAmount: null };
    expect(looksLikeTrade(none, normalizeInvoice(none))).toBe(false);
    expect(looksLikeTrade(answer, normalizeInvoice(answer))).toBe(true);
  });

  it("believes the figures over a 'not a trade' only when units and price are both there", () => {
    const denied = { ...answer, isTradeConfirmation: false };
    expect(looksLikeTrade(denied, normalizeInvoice(denied))).toBe(true);
    const thin = { ...denied, units: null };
    expect(looksLikeTrade(thin, normalizeInvoice(thin))).toBe(false);
  });
});

describe("normalizeInvoice with empty answers", () => {
  it('reads an empty string and "unknown" as not shown', () => {
    const data = normalizeInvoice(emptyAnswer);
    expect(data.side).toBeNull();
    expect(data.instrument).toEqual({ name: null, isin: null, ticker: null, exchange: null });
    expect([data.date, data.time, data.timeZone, data.broker]).toEqual([null, null, null, null]);
    expect([data.price, data.gross, data.fees, data.total, data.fx]).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});
