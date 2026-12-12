import type { Locale } from "./config";

/**
 * The BCP 47 locale every number and date in the app is formatted with.
 * One place, so screens stop mixing en-US and en-GB: English uses en-GB
 * (day-first dates, € before the number), Spanish es-ES. Client-safe.
 */
export function intlLocaleFor(locale: Locale | string): "es-ES" | "en-GB" {
  return locale === "en" ? "en-GB" : "es-ES";
}
