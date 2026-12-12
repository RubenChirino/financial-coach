/**
 * How a search term matches a transaction's text, the same in the browser
 * (the quick filter over loaded rows) and in SQLite (the search over all of
 * them), so typing and pressing Enter find the same rows.
 *
 * SQLite's `lower()` folds only A–Z. So the text is folded that way on both
 * sides, each A–Z letter of the term is looked for in lower case, and every
 * other letter with a case as either form: "éléphant" looks for
 * `[éÉ]l[éÉ]phant`, which finds "Éléphant", "ÉLÉPHANT" and "éléphant". SQLite
 * gets it as a GLOB pattern (UTF-8 aware, case-sensitive), the browser as a
 * regular expression built from the same pieces.
 */

export interface SearchPattern {
  /** For `lower(column) GLOB ?`. */
  glob: string;
  /** For `asciiLower(text)`. */
  regex: RegExp;
}

/** Lower case for A–Z only, like SQLite's `lower()`. */
export function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

// With the `u` flag an escape must be one the context allows: `\-` is valid
// only inside a class, so each context has its own set.
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\/]/g;
const CLASS_SPECIAL = /[\]\\^-]/g;
const single = (s: string) => [...s].length === 1;
// Case pairs that toUpperCase can't give one letter for ("ß" becomes "SS").
const OTHER_CASE: Readonly<Record<string, string>> = { ß: "ẞ" };

/** The pattern for a term; null for no term, which matches everything. */
export function searchPattern(term: string): SearchPattern | null {
  const t = term.trim();
  if (!t) return null;
  let glob = "";
  let regex = "";
  for (const ch of t) {
    const forms = [ch, ch.toLowerCase(), ch.toUpperCase(), OTHER_CASE[ch] ?? ch]
      .filter(single)
      .map(asciiLower);
    const cased = [...new Set(forms)];
    if (/[A-Za-z]/.test(ch) || cased.length === 1) {
      const c = asciiLower(ch);
      // `*`, `?` and `[` are GLOB's own: a class of one is the literal.
      glob += "*?[".includes(c) ? `[${c}]` : c;
      regex += c.replace(REGEX_SPECIAL, "\\$&");
    } else {
      glob += `[${cased.join("")}]`;
      regex += `[${cased.join("").replace(CLASS_SPECIAL, "\\$&")}]`;
    }
  }
  return { glob: `*${glob}*`, regex: new RegExp(regex, "u") };
}

/** Whether `text` contains the term; true for no term, false for no text. */
export function textMatches(text: string | null, pattern: SearchPattern | null): boolean {
  if (!pattern) return true;
  if (!text) return false;
  return pattern.regex.test(asciiLower(text));
}
