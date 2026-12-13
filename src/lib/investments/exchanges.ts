/**
 * Static exchange table (provider exchange codes) and timezone helpers.
 * Client-safe. Holidays are not listed: a weekday without a bar is treated as
 * closed by the code that reads bars.
 */

export interface ExchangeInfo {
  /** IANA timezone; exchange-local days and session times use it. */
  timezone: string;
  /** Regular session, exchange-local "HH:MM". Null = daily data only (indices, FX). */
  open: string | null;
  close: string | null;
  /** In the EU: the recommendation filter's "EU listing" and Spain's 2-month loss rule. */
  eu: boolean;
  /** Usual quote currency of listings here; null when it varies. */
  currency: string | null;
}

export const EXCHANGES: Readonly<Record<string, ExchangeInfo>> = {
  XETRA: { timezone: "Europe/Berlin", open: "09:00", close: "17:30", eu: true, currency: "EUR" },
  F: { timezone: "Europe/Berlin", open: "08:00", close: "22:00", eu: true, currency: "EUR" },
  AS: { timezone: "Europe/Amsterdam", open: "09:00", close: "17:30", eu: true, currency: "EUR" },
  PA: { timezone: "Europe/Paris", open: "09:00", close: "17:30", eu: true, currency: "EUR" },
  BR: { timezone: "Europe/Brussels", open: "09:00", close: "17:30", eu: true, currency: "EUR" },
  LS: { timezone: "Europe/Lisbon", open: "08:00", close: "16:30", eu: true, currency: "EUR" },
  MC: { timezone: "Europe/Madrid", open: "09:00", close: "17:30", eu: true, currency: "EUR" },
  MI: { timezone: "Europe/Rome", open: "09:00", close: "17:30", eu: true, currency: "EUR" },
  IR: { timezone: "Europe/Dublin", open: "08:00", close: "16:30", eu: true, currency: "EUR" },
  VI: { timezone: "Europe/Vienna", open: "09:00", close: "17:30", eu: true, currency: "EUR" },
  HE: { timezone: "Europe/Helsinki", open: "10:00", close: "18:30", eu: true, currency: "EUR" },
  CO: { timezone: "Europe/Copenhagen", open: "09:00", close: "17:00", eu: true, currency: "DKK" },
  ST: { timezone: "Europe/Stockholm", open: "09:00", close: "17:30", eu: true, currency: "SEK" },
  OL: { timezone: "Europe/Oslo", open: "09:00", close: "16:20", eu: false, currency: "NOK" },
  SW: { timezone: "Europe/Zurich", open: "09:00", close: "17:30", eu: false, currency: "CHF" },
  LSE: { timezone: "Europe/London", open: "08:00", close: "16:30", eu: false, currency: null },
  US: { timezone: "America/New_York", open: "09:30", close: "16:00", eu: false, currency: "USD" },
  TO: { timezone: "America/Toronto", open: "09:30", close: "16:00", eu: false, currency: "CAD" },
  INDX: { timezone: "UTC", open: null, close: null, eu: false, currency: null },
  FOREX: { timezone: "UTC", open: null, close: null, eu: false, currency: null },
};

export function exchangeInfo(code: string): ExchangeInfo | null {
  return EXCHANGES[code] ?? null;
}

export function isEuExchange(code: string): boolean {
  return EXCHANGES[code]?.eu === true;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(value: string): boolean {
  return DAY_RE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFor(tz: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    partsFormatters.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export interface LocalParts {
  /** "YYYY-MM-DD" in the zone. */
  day: string;
  /** Minutes since local midnight. */
  minutes: number;
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** Offset of the zone from UTC at that instant, in ms. */
  offsetMs: number;
}

export function localParts(ms: number, tz: string): LocalParts {
  const parts = partsFor(tz).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const y = Number(get("year"));
  const mo = Number(get("month"));
  const d = Number(get("day"));
  const h = Number(get("hour"));
  const mi = Number(get("minute"));
  const s = Number(get("second"));
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: h * 60 + mi,
    weekday: WEEKDAYS[get("weekday")] ?? 1,
    offsetMs: asUtc - (ms - (((ms % 1000) + 1000) % 1000)),
  };
}

export function localDay(ms: number, tz: string): string {
  return localParts(ms, tz).day;
}

/** UTC instant of a wall-clock time in a zone (DST-aware; a skipped hour moves forward). */
export function zonedToUtc(day: string, hhmm: string, tz: string): number {
  const [y, mo, d] = day.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const guess = Date.UTC(y ?? 0, (mo ?? 1) - 1, d ?? 1, h ?? 0, mi ?? 0);
  const first = guess - localParts(guess, tz).offsetMs;
  const second = guess - localParts(first, tz).offsetMs;
  return second;
}

export function addDays(day: string, n: number): string {
  const ms = Date.parse(`${day}T00:00:00Z`) + n * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function weekdayOf(day: string): number {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
}

export function isWeekday(day: string): boolean {
  return weekdayOf(day) <= 5;
}

/** The next Monday–Friday on or after `day`. */
export function weekdayOnOrAfter(day: string): string {
  let d = day;
  while (!isWeekday(d)) d = addDays(d, 1);
  return d;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export interface SessionSnap {
  /** Instant the order would have filled at. */
  atMs: number;
  /** Exchange-local day of `atMs`. */
  day: string;
  /** True when the input instant was outside the session and moved to the next open. */
  snapped: boolean;
}

/**
 * Where a market order placed at `atMs` would have filled: the same instant
 * during the session, otherwise the next weekday's open. Exchanges without
 * session hours return the instant unchanged.
 */
export function snapToSession(exchange: string, atMs: number): SessionSnap {
  const info = exchangeInfo(exchange);
  const tz = info?.timezone ?? "UTC";
  const local = localParts(atMs, tz);
  if (!info?.open || !info.close) return { atMs, day: local.day, snapped: false };
  const open = toMinutes(info.open);
  const close = toMinutes(info.close);
  if (local.weekday <= 5 && local.minutes >= open && local.minutes < close) {
    return { atMs, day: local.day, snapped: false };
  }
  const startDay = local.weekday <= 5 && local.minutes < open ? local.day : addDays(local.day, 1);
  const day = weekdayOnOrAfter(startDay);
  return { atMs: zonedToUtc(day, info.open, tz), day, snapped: true };
}

/** True while the exchange's regular session is open (holidays not known). */
export function isSessionOpen(exchange: string, atMs: number): boolean {
  const info = exchangeInfo(exchange);
  if (!info?.open || !info.close) return false;
  const local = localParts(atMs, info.timezone);
  return (
    local.weekday <= 5 &&
    local.minutes >= toMinutes(info.open) &&
    local.minutes < toMinutes(info.close)
  );
}

/**
 * Whether a stored quote prices a listing better than its latest daily close.
 * A delayed quote can be from any minute of its session, so once that day is
 * over its close wins; a newer quote than the close always stands.
 */
export function quoteStands(quoteDay: string, closeDay: string | null, today: string): boolean {
  return closeDay === null || quoteDay > closeDay || (quoteDay === closeDay && quoteDay >= today);
}
