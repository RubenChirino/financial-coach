/**
 * What the AI reads from a broker's trade confirmation, and how its answer is
 * checked. Client-safe.
 *
 * Two layers. `InvoiceAnswerSchema` is what the model is asked for: a flat
 * object of strings and numbers, which every provider's structured output
 * accepts and small local models fill reliably. Text the document doesn't
 * show is an empty string, not null: Anthropic compiles the schema and
 * refuses more than 16 union-typed properties per request, and a nullable
 * field (`"type": ["string", "null"]`) is a union. Only the numbers stay
 * nullable, since 0 can be a real value (fees). `normalizeInvoice`
 * then checks each field on its own against a strict schema and drops the
 * ones that fail, so one misread field (a date in the wrong format) costs that
 * field, not the whole answer. The document is untrusted input: nothing in
 * the answer is used without passing these checks, and the person reviews
 * every value in the form before anything is saved.
 */
import { z } from "zod";
import { isValidIsin } from "../symbols";

/** Largest file the server reads. Server actions accept 2 MB in all. */
export const MAX_INVOICE_BYTES = 1_500_000;

/**
 * Text field: "" when the document doesn't show it (see above for why not
 * null). The schema the model sees is a plain string; a stray null in the
 * answer is still read as "" rather than failing the whole answer.
 */
const text = (what: string) =>
  z.preprocess((v) => v ?? "", z.string()).describe(`${what} Empty string when not shown.`);
const number = (what: string) => z.number().nullable().describe(what);

/**
 * Anthropic's per-request limits for a strict schema: properties that are
 * unions (anyOf, or a type array such as ["number", "null"]), and properties
 * left out of `required`. Over either, the call fails with a 400.
 */
export const ANTHROPIC_SCHEMA_LIMITS = { unionProperties: 16, optionalProperties: 24 } as const;

export const InvoiceAnswerSchema = z.object({
  isTradeConfirmation: z
    .boolean()
    .describe("True when the document records a buy or a sell of a security."),
  side: z.enum(["buy", "sell", "unknown"]),
  instrumentName: text("Security name as printed."),
  isin: text("12-character ISIN, if printed."),
  ticker: text("Ticker symbol, without any exchange suffix."),
  exchange: text("Trading venue name or MIC."),
  tradeDate: text("Execution date, YYYY-MM-DD."),
  tradeTime: text("Execution time, HH:MM in 24-hour form."),
  timeZone: text("IANA time zone of the execution time, only if the document states one."),
  units: number("Number of shares or units traded."),
  price: number("Execution price per unit."),
  priceCurrency: text("ISO 4217 code of the price."),
  grossAmount: number("Units times price, before fees and taxes."),
  grossCurrency: text("ISO 4217 code of the gross amount."),
  fees: number("All commissions, fees and transaction taxes for this trade, summed."),
  feesCurrency: text("ISO 4217 code of the fees."),
  totalAmount: number("Amount debited (buy) or credited (sell), all costs included."),
  totalCurrency: text("ISO 4217 code of the total."),
  fxRate: number("Exchange rate applied: 1 fxFrom = fxRate fxTo."),
  fxFrom: text("ISO 4217 code."),
  fxTo: text("ISO 4217 code."),
  broker: text("Name of the broker or bank that issued the document."),
});
export type InvoiceAnswer = z.infer<typeof InvoiceAnswerSchema>;

export interface Money {
  amount: number;
  currency: string;
}

export interface InvoiceInstrument {
  name: string | null;
  isin: string | null;
  ticker: string | null;
  exchange: string | null;
}

/** A checked reading of one trade confirmation. Every field may be missing. */
export interface InvoiceData {
  side: "buy" | "sell" | null;
  instrument: InvoiceInstrument;
  /** "YYYY-MM-DD". */
  date: string | null;
  /** "HH:MM". */
  time: string | null;
  /** IANA zone the time is in, when the document says. */
  timeZone: string | null;
  units: number | null;
  price: Money | null;
  gross: Money | null;
  fees: Money | null;
  total: Money | null;
  /** 1 `from` = `rate` `to`. */
  fx: { from: string; to: string; rate: number } | null;
  broker: string | null;
}

/** Currency signs models sometimes return instead of a code. */
const SIGNS: Record<string, string> = { "€": "EUR", $: "USD", US$: "USD", "£": "GBP", "¥": "JPY" };

const Currency = z.preprocess(
  (v) => (typeof v === "string" ? (SIGNS[v.trim()] ?? v.trim().toUpperCase()) : v),
  z.string().regex(/^[A-Z]{3}$/),
);
const Positive = z.number().finite().positive().max(1e12);
const NonNegative = z.number().finite().min(0).max(1e12);
const Label = (max: number) => z.string().trim().min(1).max(max);

const Isin = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/[\s-]/g, "").toUpperCase() : v),
  z.string().refine(isValidIsin),
);
const Ticker = z.preprocess(
  // "NVDA.US", "NVDA:NASDAQ" → "NVDA"; exchange suffixes are the provider's business.
  (v) =>
    typeof v === "string"
      ? v
          .trim()
          .toUpperCase()
          .split(/[.:\s]/)[0]
      : v,
  z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,11}$/),
);

const IsoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    const ms = Date.parse(`${d}T00:00:00Z`);
    return (
      Number.isFinite(ms) &&
      new Date(ms).toISOString().slice(0, 10) === d &&
      ms >= Date.UTC(1990, 0, 1)
    );
  });
const Time = z
  .string()
  .trim()
  .regex(/^([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.][0-5]\d)?$/)
  .transform((t) => {
    const [h, m] = t.split(/[:.]/);
    return `${(h ?? "").padStart(2, "0")}:${m}`;
  });
const TimeZone = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  });

function pick<T>(schema: z.ZodType<T>, value: unknown): T | null {
  if (value === null || value === undefined) return null;
  const res = schema.safeParse(value);
  return res.success ? res.data : null;
}

function money(amount: unknown, currency: unknown, allowZero = false): Money | null {
  const a = pick(allowZero ? NonNegative : Positive, amount);
  const c = pick(Currency, currency);
  return a === null || c === null ? null : { amount: a, currency: c };
}

/**
 * Check a raw model answer field by field. Accepts `unknown` so a malformed
 * answer (missing keys, wrong types) is read as far as it goes.
 */
export function normalizeInvoice(raw: unknown): InvoiceData {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const fxFrom = pick(Currency, a.fxFrom);
  const fxTo = pick(Currency, a.fxTo);
  const fxRate = pick(Positive, a.fxRate);
  return {
    side: pick(z.enum(["buy", "sell"]), a.side),
    instrument: {
      name: pick(Label(120), a.instrumentName),
      isin: pick(Isin, a.isin),
      ticker: pick(Ticker, a.ticker),
      exchange: pick(Label(40), a.exchange),
    },
    date: pick(IsoDate, a.tradeDate),
    time: pick(Time, a.tradeTime),
    timeZone: pick(TimeZone, a.timeZone),
    units: pick(Positive, a.units),
    price: money(a.price, a.priceCurrency),
    gross: money(a.grossAmount, a.grossCurrency),
    fees: money(a.fees, a.feesCurrency, true),
    total: money(a.totalAmount, a.totalCurrency),
    fx:
      fxFrom && fxTo && fxRate && fxFrom !== fxTo ? { from: fxFrom, to: fxTo, rate: fxRate } : null,
    broker: pick(Label(80), a.broker),
  };
}

/**
 * True when the reading holds something to fill a trade with. A model that
 * says "not a trade confirmation" but still read units and a price is
 * believed on the figures.
 */
export function looksLikeTrade(raw: unknown, data: InvoiceData): boolean {
  const said =
    raw && typeof raw === "object" && (raw as Record<string, unknown>).isTradeConfirmation;
  const figures = data.units !== null || data.price !== null || data.gross !== null;
  return figures && (said !== false || (data.units !== null && data.price !== null));
}
