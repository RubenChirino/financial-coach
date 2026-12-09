/**
 * What a monogram shows and which colour it gets. Pure, so lists render the
 * same mark for the same name on the server and in the browser.
 */

/** Precious metals read better as their chemical symbols than as tickers. */
const SYMBOLS: Record<string, string> = { XAU: "Au", XAG: "Ag", XPT: "Pt", XPD: "Pd" };

/** Up to 4 characters of a ticker or code, else the initials of a name (max 2). */
export function monogramText(name: string, code?: string | null): string {
  const c = code?.trim().toUpperCase();
  if (c) return SYMBOLS[c] ?? c.replace(/[^A-Z0-9]/g, "").slice(0, 4);
  const words = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  // By code point, never UTF-16 unit, so a letter outside the BMP (𠮷)
  // isn't cut in half.
  const first = words[0] ? Array.from(words[0]) : [];
  if (first.length === 0) return "·";
  const second = words[1] ? Array.from(words[1]) : [];
  return (second.length > 0 ? first[0]! + second[0]! : first.slice(0, 2).join("")).toUpperCase();
}

/** Seven series colours; the eighth slot is kept for "Other". */
export const MONOGRAM_TONES = 7;

/** A stable 1..7 for a key (FNV-1a), so a merchant keeps its colour everywhere. */
export function monogramTone(key: string): number {
  let h = 0x811c9dc5;
  for (const ch of key.trim().toLowerCase()) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % MONOGRAM_TONES) + 1;
}
