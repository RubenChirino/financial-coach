/**
 * Turns a checked invoice reading into values for the buy and sell dialog.
 * Pure and client-safe: the dialog runs it with the browser's time zone and
 * locale, and the tests run it with fixed ones.
 *
 * The dialog's amount and fees are in the home currency, its price in the
 * instrument's quote currency. A figure in any other currency is converted
 * only with the rate printed on the document; otherwise it is left empty and
 * a warning says what the document showed, so nothing is silently mixed up.
 */
import { CATALOG_PREFIX, looseName, matchCatalog } from "../broker-catalog";
import { localParts, zonedToUtc } from "../exchanges";
import { toInputNumber } from "../input";
import type { InstrumentOption } from "../instruments";
import type { InvoiceData, InvoiceInstrument, Money } from "./schema";

export type InvoiceField =
  | "instrument"
  | "when"
  | "units"
  | "amount"
  | "price"
  | "fees"
  | "includesFees"
  | "broker";

/** Fields the dialog reports as unread when the invoice didn't fill them. */
export const REPORTED_FIELDS: readonly InvoiceField[] = [
  "instrument",
  "when",
  "units",
  "price",
  "amount",
  "fees",
  "broker",
];

export type InvoiceWarningCode =
  | "looks_like_sell"
  | "looks_like_buy"
  | "instrument_mismatch"
  | "instrument_search"
  | "price_currency"
  | "amount_currency"
  | "fees_currency"
  | "converted"
  | "time_missing"
  | "time_zone_assumed"
  | "future_date"
  | "broker_unknown"
  | "broker_ambiguous"
  | "broker_new";

export interface InvoiceWarning {
  code: InvoiceWarningCode;
  /** Already formatted for display. */
  values?: Record<string, string>;
}

export interface InvoiceFormValues {
  /** `datetime-local` value in the browser's zone. */
  when: string;
  units: string;
  amount: string;
  price: string;
  fees: string;
  includesFees: boolean;
  brokerId: string;
}

/** How the instrument was settled before the rest is mapped. */
export type InstrumentOutcome =
  /** The dialog already had one (from a holding, or the person picked it). */
  | { kind: "given"; symbol: string; name: string; currency: string }
  /** The invoice matched a stored instrument, now selected. */
  | { kind: "matched"; symbol: string; name: string; currency: string }
  /** No stored match: the picker opens with this search. */
  | { kind: "search"; query: string }
  | { kind: "none" };

export interface PrefillContext {
  side: "buy" | "sell";
  homeCurrency: string;
  instrument: InstrumentOutcome;
  brokers: readonly { id: number; name: string; archived: boolean }[];
  /** Locale numbers are written in, as the person types them. */
  locale: string;
  /** The browser's IANA zone: the dialog's date and time are local to it. */
  timeZone: string;
  nowMs: number;
}

export interface InvoicePrefill {
  values: Partial<InvoiceFormValues>;
  filled: InvoiceField[];
  missing: InvoiceField[];
  warnings: InvoiceWarning[];
}

function fmtMoney(m: Money, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: m.currency,
      maximumFractionDigits: 6,
    }).format(m.amount);
  } catch {
    return `${m.amount} ${m.currency}`;
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** `m` in `home`: as printed, or through the document's own exchange rate. */
export function toHome(
  m: Money,
  home: string,
  fx: InvoiceData["fx"],
): { amount: number; converted: boolean } | null {
  if (m.currency === home) return { amount: m.amount, converted: false };
  if (fx?.from === m.currency && fx.to === home) {
    return { amount: round2(m.amount * fx.rate), converted: true };
  }
  if (fx?.from === home && fx.to === m.currency) {
    return { amount: round2(m.amount / fx.rate), converted: true };
  }
  return null;
}

/** The price to type for an instrument quoted in `currency`, or null when it doesn't fit. */
export function priceFor(data: InvoiceData, currency: string, locale: string): string | null {
  if (!data.price || data.price.currency !== currency) return null;
  return toInputNumber(data.price.amount, 6, locale);
}

export { looseName };

/** The broker an invoice names, among the person's own; null unless exactly one fits. */
export function matchBroker(
  name: string,
  brokers: PrefillContext["brokers"],
): { id: number; name: string } | null {
  const wanted = looseName(name);
  if (wanted.length < 2) return null;
  const live = brokers.filter((b) => !b.archived);
  const exact = live.filter((b) => looseName(b.name) === wanted);
  if (exact.length === 1) return exact[0] ?? null;
  // "Trade Republic Bank GmbH" on the invoice, "Trade Republic" in the list.
  const partial = live.filter((b) => {
    const mine = looseName(b.name);
    return mine.length >= 3 && (wanted.includes(mine) || mine.includes(wanted));
  });
  return partial.length === 1 ? (partial[0] ?? null) : null;
}

function codeOf(symbol: string): string {
  const dot = symbol.lastIndexOf(".");
  return (dot > 0 ? symbol.slice(0, dot) : symbol).toUpperCase();
}

/**
 * True when the invoice is clearly about another instrument than the one in
 * the dialog: its ticker differs and the names share no word.
 */
export function instrumentMismatch(
  given: { symbol: string; name: string },
  inv: InvoiceInstrument,
): boolean {
  if (!inv.ticker && !inv.name) return false;
  if (inv.ticker && codeOf(given.symbol) === inv.ticker) return false;
  if (inv.name) {
    const words = (s: string) =>
      s
        .split(/\s+/)
        .map(looseName)
        .filter((w) => w.length >= 3);
    const mine = new Set(words(given.name));
    if (words(inv.name).some((w) => mine.has(w))) return false;
  }
  return true;
}

/** Searches to try for the invoice's instrument, most specific first. */
export function instrumentQueries(inv: InvoiceInstrument): string[] {
  const out = [inv.isin, inv.ticker, inv.name?.slice(0, 40)].filter(
    (q): q is string => !!q && q.trim().length >= 2,
  );
  return [...new Set(out)];
}

/**
 * The search result that is the invoice's instrument, or null when none is
 * certain. An ISIN match wins; a ticker match must not contradict the
 * invoice's ISIN, and must be the only one left after preferring the
 * invoice's price currency. Among equals a stored
 * listing comes first, then one quoted in the invoice's price currency.
 */
export function pickInstrumentMatch(
  options: readonly InstrumentOption[],
  inv: InvoiceInstrument,
  priceCurrency: string | null,
): InstrumentOption | null {
  const rank = (o: InstrumentOption) =>
    (o.currency === priceCurrency ? 2 : 0) + (o.listingId !== null ? 1 : 0);
  const best = (list: InstrumentOption[]) => [...list].sort((a, b) => rank(b) - rank(a))[0] ?? null;

  if (inv.isin) {
    const byIsin = options.filter((o) => o.isin === inv.isin);
    if (byIsin.length > 0) return best(byIsin);
  }
  if (inv.ticker) {
    // Same ticker, but a different ISIN than the invoice's: another security.
    const byTicker = options.filter(
      (o) => codeOf(o.symbol) === inv.ticker && !(inv.isin && o.isin && o.isin !== inv.isin),
    );
    const inCurrency = priceCurrency
      ? byTicker.filter((o) => o.currency === priceCurrency)
      : byTicker;
    const pool = inCurrency.length > 0 ? inCurrency : byTicker;
    const stored = pool.filter((o) => o.listingId !== null);
    if (pool.length === 1) return pool[0] ?? null;
    if (stored.length === 1) return stored[0] ?? null;
  }
  return null;
}

/** The dialog's `datetime-local` value for a wall time in the browser's zone. */
function localValue(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  const h = String(Math.floor(p.minutes / 60)).padStart(2, "0");
  const m = String(p.minutes % 60).padStart(2, "0");
  return `${p.day}T${h}:${m}`;
}

/** The mapping in progress: each step below fills fields or adds warnings. */
interface Draft {
  data: InvoiceData;
  ctx: PrefillContext;
  values: Partial<InvoiceFormValues>;
  filled: Set<InvoiceField>;
  warnings: InvoiceWarning[];
  /** Set once a figure went through the document's own exchange rate. */
  converted: boolean;
}

function warn(d: Draft, code: InvoiceWarningCode, values?: Record<string, string>) {
  d.warnings.push(values ? { code, values } : { code });
}

function fill<K extends keyof InvoiceFormValues>(
  d: Draft,
  field: InvoiceField,
  key: K,
  value: InvoiceFormValues[K],
) {
  d.values[key] = value;
  d.filled.add(field);
}

/** The instrument, and with it the quote currency the price is typed in. */
function mapInstrument(d: Draft): string | null {
  const inst = d.ctx.instrument;
  if (inst.kind === "search") warn(d, "instrument_search", { query: inst.query });
  if (inst.kind !== "given" && inst.kind !== "matched") return null;
  if (inst.kind === "matched") d.filled.add("instrument");
  if (inst.kind === "given" && instrumentMismatch(inst, d.data.instrument)) {
    const { name, ticker } = d.data.instrument;
    warn(d, "instrument_mismatch", { name: name ?? ticker ?? "" });
  }
  return inst.currency;
}

function mapWhen(d: Draft) {
  const { date, time, timeZone } = d.data;
  if (!date) return;
  const ms = zonedToUtc(date, time ?? "12:00", timeZone ?? d.ctx.timeZone);
  if (ms > d.ctx.nowMs) {
    warn(d, "future_date", { date });
    return;
  }
  fill(d, "when", "when", localValue(ms, d.ctx.timeZone));
  if (!time) warn(d, "time_missing");
  else if (!timeZone) warn(d, "time_zone_assumed");
}

function mapPrice(d: Draft, quote: string | null) {
  if (!d.data.price || !quote) return;
  const price = priceFor(d.data, quote, d.ctx.locale);
  if (price !== null) fill(d, "price", "price", price);
  else warn(d, "price_currency", { price: fmtMoney(d.data.price, d.ctx.locale), currency: quote });
}

/**
 * The amount: the gross in the home currency, else the total that left or
 * reached the account (then "includes fees"). A figure as printed beats one
 * converted with the document's rate.
 */
function mapAmount(d: Draft) {
  const { data, ctx } = d;
  const candidates: { money: Money; includesFees: boolean }[] = [];
  if (data.gross) candidates.push({ money: data.gross, includesFees: false });
  if (data.total) candidates.push({ money: data.total, includesFees: true });
  const chosen = candidates
    .map((c) => ({ ...c, home: toHome(c.money, ctx.homeCurrency, data.fx) }))
    .filter((c) => c.home !== null)
    .sort((a, b) => Number(a.home?.converted) - Number(b.home?.converted))[0];
  if (chosen?.home) {
    fill(d, "amount", "amount", toInputNumber(chosen.home.amount, 2, ctx.locale));
    fill(d, "includesFees", "includesFees", chosen.includesFees);
    d.converted ||= chosen.home.converted;
  } else if (candidates[0]) {
    warn(d, "amount_currency", {
      amount: fmtMoney(candidates[0].money, ctx.locale),
      currency: ctx.homeCurrency,
    });
  }
}

function mapFees(d: Draft) {
  const { data, ctx } = d;
  if (!data.fees) return;
  const fees = toHome(data.fees, ctx.homeCurrency, data.fx);
  if (fees) {
    fill(d, "fees", "fees", toInputNumber(fees.amount, 2, ctx.locale));
    d.converted ||= fees.converted;
  } else {
    warn(d, "fees_currency", {
      fees: fmtMoney(data.fees, ctx.locale),
      currency: ctx.homeCurrency,
    });
  }
}

function mapBroker(d: Draft) {
  if (!d.data.broker) return;
  const broker = matchBroker(d.data.broker, d.ctx.brokers);
  if (broker) return fill(d, "broker", "brokerId", String(broker.id));
  // A popular broker: one of theirs under another name, or a new one to add on save.
  const known = matchCatalog(d.data.broker);
  if (!known) return warn(d, "broker_unknown", { broker: d.data.broker });
  const own = d.ctx.brokers.filter((b) => !b.archived && matchCatalog(b.name)?.key === known.key);
  if (own.length === 1 && own[0]) return fill(d, "broker", "brokerId", String(own[0].id));
  // Several of theirs ("IBKR Personal", "IBKR Joint"): the person picks one.
  // The empty value clears a broker picked before, which the invoice
  // contradicts; it isn't marked as filled from the document.
  if (own.length > 1) {
    d.values.brokerId = "";
    return warn(d, "broker_ambiguous", { broker: known.name });
  }
  fill(d, "broker", "brokerId", `${CATALOG_PREFIX}${known.key}`);
  warn(d, "broker_new", { broker: known.name });
}

/**
 * Fields the document didn't yield at all. A figure that was read but not
 * filled already has its warning.
 */
function unreadFields(d: Draft): InvoiceField[] {
  const { data, filled } = d;
  const read: Record<InvoiceField, boolean> = {
    instrument: d.ctx.instrument.kind !== "none",
    when: data.date !== null,
    units: data.units !== null,
    // Units with a price give the amount, and units with an amount give the
    // price, so either one alone isn't worth flagging.
    amount: data.gross !== null || data.total !== null || (data.units !== null && !!data.price),
    price: data.price !== null || (data.units !== null && filled.has("amount")),
    fees: data.fees !== null,
    includesFees: true,
    broker: data.broker !== null,
  };
  return REPORTED_FIELDS.filter((f) => !filled.has(f) && !read[f]);
}

/** Map a reading onto the dialog. Only fields it could fill appear in `values`. */
export function invoiceToForm(data: InvoiceData, ctx: PrefillContext): InvoicePrefill {
  const d: Draft = { data, ctx, values: {}, filled: new Set(), warnings: [], converted: false };
  if (data.side && data.side !== ctx.side) {
    warn(d, data.side === "sell" ? "looks_like_sell" : "looks_like_buy");
  }
  const quote = mapInstrument(d);
  mapWhen(d);
  if (data.units !== null) fill(d, "units", "units", toInputNumber(data.units, 8, ctx.locale));
  mapPrice(d, quote);
  mapAmount(d);
  mapFees(d);
  if (d.converted && data.fx) {
    warn(d, "converted", {
      rate: `1 ${data.fx.from} = ${toInputNumber(data.fx.rate, 6, ctx.locale)} ${data.fx.to}`,
      currency: ctx.homeCurrency,
    });
  }
  mapBroker(d);
  return {
    values: d.values,
    filled: [...d.filled],
    missing: unreadFields(d),
    warnings: d.warnings,
  };
}
