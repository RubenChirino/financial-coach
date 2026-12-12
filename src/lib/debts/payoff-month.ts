/** The first day of the month `months` from now, as "YYYY-MM-DD". */
export function payoffDate(months: number, now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1));
  return d.toISOString().slice(0, 10);
}

/** "March 2028": the month `months` from now, capitalised, in the user's language. */
export function payoffMonth(months: number, intlLocale: string, now: Date = new Date()): string {
  const text = new Intl.DateTimeFormat(intlLocale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${payoffDate(months, now)}T00:00:00Z`));
  return text.charAt(0).toLocaleUpperCase(intlLocale) + text.slice(1);
}
