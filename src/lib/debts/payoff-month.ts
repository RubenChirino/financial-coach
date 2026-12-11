/** "March 2028": the month `months` from now, capitalised, in the user's language. */
export function payoffMonth(months: number, intlLocale: string, now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1));
  const text = new Intl.DateTimeFormat(intlLocale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
  return text.charAt(0).toLocaleUpperCase(intlLocale) + text.slice(1);
}
