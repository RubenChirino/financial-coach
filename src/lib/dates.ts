/** A calendar month in UTC: `[start, end)` and its `YYYY-MM` label. */
export interface MonthRange {
  start: Date;
  end: Date;
  label: string;
}

/**
 * The month `offset` months from the current one (0 = this month, -1 = the
 * previous). UTC throughout, so a month never shifts around DST or with the
 * server's timezone.
 */
export function monthRange(offset = 0, now: Date = new Date()): MonthRange {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + offset;
  const start = new Date(Date.UTC(y, m, 1));
  const end = new Date(Date.UTC(y, m + 1, 1));
  const label = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
  return { start, end, label };
}

/**
 * How many calendar months `date` lies from `now`'s month (UTC), as a
 * non-positive offset for `monthRange`: 0 = same month (or later), -2 = two
 * months earlier.
 */
export function monthOffsetOf(date: Date, now: Date = new Date()): number {
  const offset =
    (date.getUTCFullYear() - now.getUTCFullYear()) * 12 + (date.getUTCMonth() - now.getUTCMonth());
  return Math.min(0, offset);
}
