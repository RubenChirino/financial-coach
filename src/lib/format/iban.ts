/**
 * Format an IBAN for display: 2-letter country code, then 2-digit checksum,
 * then groups of 4. Example:
 *   "ES9121000418450200051332" → "ES 91 2100 0418 4502 0005 1332"
 *
 * Returns the input unchanged if it doesn't look like a plausible IBAN
 * (so partial values, IDs, etc. pass through harmlessly).
 */
export function formatIban(raw: string): string {
  if (!raw) return raw;
  const cleaned = raw.replace(/\s+/g, "").toUpperCase();
  if (!isLikelyIban(cleaned)) return raw;

  const country = cleaned.slice(0, 2);
  const checksum = cleaned.slice(2, 4);
  const body = cleaned.slice(4);
  const groups = body.match(/.{1,4}/g) ?? [];
  return [country, checksum, ...groups].join(" ");
}

const IBAN_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

export function isLikelyIban(value: string): boolean {
  return IBAN_RE.test(value.replace(/\s+/g, "").toUpperCase());
}

/**
 * A display name for an account number that doesn't store the number: the
 * country and check digits of an IBAN plus its last four characters
 * ("ES91 •••• 1332"), or just the last four of anything else. Used where the
 * name is kept in plaintext; the full number stays encrypted.
 */
export function maskAccountNumber(raw: string): string {
  const cleaned = raw.replace(/\s+/g, "").toUpperCase();
  const last4 = cleaned.slice(-4);
  if (isLikelyIban(cleaned)) return `${cleaned.slice(0, 4)} •••• ${last4}`;
  return `•••• ${last4}`;
}
