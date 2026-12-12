/** How long ago something happened, briefly and in the user's language: "2 hr ago", "yesterday". */
export function timeAgo(date: Date, intlLocale: string, now: Date = new Date()): string {
  const fmt = new Intl.RelativeTimeFormat(intlLocale, { numeric: "auto", style: "short" });
  const minutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));
  // In minutes, "this minute" is all Intl has for zero; "now" reads better.
  if (minutes < 1) return fmt.format(0, "second");
  if (minutes < 60) return fmt.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return fmt.format(-hours, "hour");
  return fmt.format(-Math.floor(hours / 24), "day");
}
