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

/** How long before the end a consent is worth a warning. */
const SOON_DAYS = 14;
const DAY_MS = 86_400_000;

export type ConsentNotice =
  | { state: "expired" }
  /** Whole days left; 0 is today. */
  | { state: "soon"; days: number };

/** What to say about a consent that ended or is about to; null when there is nothing to say. */
export function consentNotice(
  expiresAt: Date | null,
  status: string,
  now: Date = new Date(),
): ConsentNotice | null {
  if (status === "expired") return { state: "expired" };
  if (expiresAt === null) return null;
  const left = expiresAt.getTime() - now.getTime();
  if (left <= 0) return { state: "expired" };
  const days = Math.floor(left / DAY_MS);
  return days <= SOON_DAYS ? { state: "soon", days } : null;
}
