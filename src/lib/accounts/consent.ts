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
