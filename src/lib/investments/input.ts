/**
 * Reading what people type into the Investments dialogs. Client-safe.
 */

/**
 * A positive decimal typed in either convention: "1234.5", "1234,5",
 * "1.234,5" or "1,234.5". With both separators the last one is the decimal
 * point; a separator that repeats ("1.234.567") groups thousands; a lone one
 * is the decimal point. Undefined when empty or not a number. The dialogs
 * preview what was understood before anything is saved.
 */
export function parseDecimal(raw: string): number | undefined {
  const s = raw.trim().replace(/[\s  ']/g, "");
  if (s === "") return undefined;
  const comma = s.lastIndexOf(",");
  const dot = s.lastIndexOf(".");
  let normalized: string;
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? "," : ".";
    const group = decimal === "," ? "." : ",";
    normalized = s.split(group).join("").replace(decimal, ".");
  } else {
    const sep = comma >= 0 ? "," : dot >= 0 ? "." : null;
    if (sep === null) normalized = s;
    else if (s.indexOf(sep) !== s.lastIndexOf(sep)) normalized = s.split(sep).join("");
    else normalized = s.replace(sep, ".");
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(normalized)) return undefined;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : undefined;
}

/** Cents from a typed amount, rounded half up. */
export function parseCents(raw: string): number | undefined {
  const n = parseDecimal(raw);
  return n === undefined ? undefined : Math.round(Number((n * 100).toFixed(6)));
}

/**
 * A number to prefill an input with, as the person would type it: the
 * locale's decimal mark, no grouping, no trailing zeros, never exponent
 * notation. `parseDecimal` reads it back exactly.
 */
export function toInputNumber(n: number, maxDigits: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    maximumFractionDigits: maxDigits,
  }).format(n);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A `datetime-local` value ("2026-11-28T15:30") in the browser's time zone. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `date` value ("2026-11-28") in the browser's time zone. */
export function toLocalDay(ms: number): string {
  return toLocalInput(ms).slice(0, 10);
}

/** The instant a `datetime-local` (or `date`, at noon) value names, in the browser's zone. */
export function fromLocalInput(value: string): number | null {
  const v = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00` : value;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The instant stored for a date-only event (a dividend, a fee): noon local,
 * so the day survives a time-zone shift. For today before noon it is now
 * instead, or the dialog's own default would be refused as in the future.
 */
export function instantForDay(day: string, now = Date.now()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const noon = fromLocalInput(day);
  if (noon === null) return null;
  return day === toLocalDay(now) ? Math.min(noon, now) : noon;
}

/** The browser's IANA time zone, stored beside each instant. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
