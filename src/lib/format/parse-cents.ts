/**
 * "12", "12.5" or "12,50" → 1200, 1250, 1250. Null for anything else: empty,
 * negative, not a number, or more than two decimals, which would be rounded
 * to an amount nobody typed.
 */
export function parseCents(text: string): number | null {
  const m = /^(\d*)(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!m || (!m[1] && !m[2])) return null;
  const cents = Number(m[1] || 0) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}
