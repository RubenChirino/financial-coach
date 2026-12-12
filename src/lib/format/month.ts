/** First letter in capitals, for a date that starts a line. */
export function capitalize(text: string, intlLocale: string): string {
  return text.charAt(0).toLocaleUpperCase(intlLocale) + text.slice(1);
}

/** "2026-11" as the language writes it inside a sentence: "November", "noviembre". */
export function monthName(month: string, intlLocale: string): string {
  return new Intl.DateTimeFormat(intlLocale, { month: "long", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
}

/** "2026-11" as a label: "November 2026", "Noviembre de 2026". */
export function monthLabel(month: string, intlLocale: string): string {
  const text = new Intl.DateTimeFormat(intlLocale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
  return capitalize(text, intlLocale);
}
