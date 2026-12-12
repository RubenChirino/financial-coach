/**
 * When a bank connection's consent really ends, as far as we know it.
 * Pure, so it is tested directly and can run on the client.
 */

export type ConnectionProvider = "gocardless" | "demo" | "truelayer" | "manual";

/**
 * The stored `requisitions.expires_at` when it is a real consent end, else
 * null. GoCardless links store the creation time plus the history window
 * (`MAX_HISTORY_DAYS`), an estimate the provider never confirmed, so their
 * date is not shown as a consent expiry.
 */
export function knownConsentExpiry(
  provider: ConnectionProvider,
  expiresAt: Date | null,
): Date | null {
  if (provider === "gocardless") return null;
  return expiresAt;
}

import { APP_TIME_ZONE } from "@/lib/i18n/time-zone";

/** How long before the end a consent is worth a warning. */
const SOON_DAYS = 14;
const DAY_MS = 86_400_000;

export type ConsentNotice =
  | { state: "expired" }
  /** Calendar days left in the zone it was asked for; 0 is today. */
  | { state: "soon"; days: number };

/** What to say about a consent that ended or is about to; null when there is nothing to say. */
export function consentNotice(
  expiresAt: Date | null,
  status: string,
  now: Date = new Date(),
  timeZone: string = APP_TIME_ZONE,
): ConsentNotice | null {
  if (status === "expired") return { state: "expired" };
  if (expiresAt === null) return null;
  if (expiresAt.getTime() <= now.getTime()) return { state: "expired" };
  // Dates, not hours: ending at 01:00 tomorrow is tomorrow, not "today".
  const days = Math.round((dayNumber(expiresAt, timeZone) - dayNumber(now, timeZone)) / DAY_MS);
  return days <= SOON_DAYS ? { state: "soon", days } : null;
}

/** Midnight UTC of the calendar date `at` falls on in `timeZone`. */
function dayNumber(at: Date, timeZone: string): number {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(at)
    .split("-")
    .map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/**
 * How much of a consent is left, for the ring on its connection: the share
 * of the time between linking and the end that remains, and the calendar
 * days left. Null when the end is unknown.
 */
export function consentLeft(
  createdAt: Date,
  expiresAt: Date | null,
  now: Date = new Date(),
  timeZone: string = APP_TIME_ZONE,
): { share: number; days: number } | null {
  if (expiresAt === null) return null;
  const total = expiresAt.getTime() - createdAt.getTime();
  const left = expiresAt.getTime() - now.getTime();
  if (left <= 0) return { share: 0, days: 0 };
  const share = total > 0 ? Math.min(1, left / total) : 0;
  const days = Math.max(
    0,
    Math.round((dayNumber(expiresAt, timeZone) - dayNumber(now, timeZone)) / DAY_MS),
  );
  return { share, days };
}
