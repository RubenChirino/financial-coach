import { UNITS_SCALE } from "@/lib/investments/types";

/** Display helpers for the Investments views. Client-safe. */

export function fmtUnits(unitsE8: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 8 }).format(unitsE8 / UNITS_SCALE);
}

export function fmtPrice(value: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: value < 1 ? 6 : 4,
  }).format(value);
}

export function fmtNumber(value: number, locale: string, maxDigits = 6): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: maxDigits }).format(value);
}

/** A percentage; signed (+2.5 %) by default, for changes. */
export function fmtPct(value: number, locale: string, signed = true): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(value);
}

export function fmtDateTime(ms: number, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(ms);
}

export function fmtDay(ms: number, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }).format(ms);
}

/** A calendar day stored as YYYY-MM-DD: the same day in every time zone. */
export function fmtIsoDay(day: string, locale: string): string {
  return fmtDay(Date.parse(`${day}T00:00:00Z`), locale, "UTC");
}

/** Colour for a gain or a loss; neutral for zero or unknown. */
export function pnlColor(value: number | null | undefined): string | undefined {
  if (value === null || value === undefined || value === 0) return undefined;
  return value > 0 ? "var(--gain)" : "var(--loss)";
}
