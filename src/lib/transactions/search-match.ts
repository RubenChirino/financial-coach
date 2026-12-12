/**
 * How a search term matches a transaction's text, the same in the browser
 * (the quick filter over loaded rows) and in SQLite (the search over all of
 * them), so typing and pressing Enter find the same rows.
 *
 * SQLite's `lower()` and `LIKE` fold only ASCII letters. To still find
 * "CAFÉ" (bank descriptions are often upper case) from "café", and "Café"
 * from "CAFÉ", the term is tried in its lower and its upper case form.
 */

/** Lower case for A–Z only, like SQLite's `lower()`. */
export function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** The forms of a term to look for in `asciiLower(text)`; empty for no term. */
export function searchForms(term: string): string[] {
  const t = term.trim();
  if (!t) return [];
  return [...new Set([asciiLower(t.toLowerCase()), asciiLower(t.toUpperCase())])];
}

/** Whether `text` contains the term in any of its forms. */
export function textMatches(text: string | null, forms: readonly string[]): boolean {
  if (forms.length === 0) return true;
  if (!text) return false;
  const folded = asciiLower(text);
  return forms.some((f) => folded.includes(f));
}
