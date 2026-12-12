/**
 * Percentages for changes ("+8,9 %", "−2.4%") and which way they point.
 * Client-safe. Ratios in, so 0.089 reads as +8.9 %.
 */

export type DeltaDirection = "up" | "down" | "flat";

/**
 * Which way a change points. Values that round to zero at the shown
 * precision read as flat, so "0,0 %" is never drawn green or red.
 */
export function deltaDirection(ratio: number | null | undefined, digits = 1): DeltaDirection {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return "flat";
  const shown = Math.round(Math.abs(ratio) * 100 * 10 ** digits);
  if (shown === 0) return "flat";
  return ratio > 0 ? "up" : "down";
}

export interface SignedPctOptions {
  /** Fraction digits; default 1. */
  digits?: number;
  /** Leave the sign off (the ▲/▼ already says it). Default false. */
  unsigned?: boolean;
}

/** A ratio as a locale percentage, signed by default: 0.089 → "+8,9 %" (es-ES). */
export function formatSignedPct(
  ratio: number,
  locale: string,
  { digits = 1, unsigned = false }: SignedPctOptions = {},
): string {
  const value = unsigned ? Math.abs(ratio) : ratio;
  return new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: unsigned ? "never" : "exceptZero",
  }).format(value);
}

/** A yearly rate from basis points, as the number alone: 1990 → "19.9", "19,9". */
export function formatRate(bps: number, intlLocale: string): string {
  return new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2 }).format(bps / 100);
}
