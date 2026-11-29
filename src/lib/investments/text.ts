/**
 * Plain-text cleanup for text that came from outside the app: feed
 * headlines and model answers. Pure.
 *
 * Markup, control characters and invisible characters (bidi overrides,
 * zero-width, tag characters, variation selectors past the emoji range) are
 * removed, whitespace is collapsed, and the result is capped. The UI renders
 * the result as text only; this keeps hidden instructions and spoofed text
 * out of prompts and screens.
 */

/** Raw text past this is never useful here; cutting it bounds the cleanup work. */
const MAX_RAW_CHARS = 8_192;

/** Controls (C0, C1) and line or paragraph separators become a space. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
/** Format characters (bidi overrides, zero-width, BOM, soft hyphen, tags) and lone surrogates go. */
const INVISIBLE = /[\p{Cf}\p{Cs}]/gu;
/** Variation selectors 17–256: no use in a headline, and a known way to hide text. */
const HIDDEN_SELECTORS = new RegExp(
  `[${String.fromCodePoint(0xe0100)}-${String.fromCodePoint(0xe01ef)}]`,
  "gu",
);
/** A tag starts with a letter, so "S&P < 5000 and > 4000" survives. Bounded by `<`, so linear. */
const MARKUP = /<\/?[a-z][^<>]*>/gi;

/** Single-line text without markup, controls or invisible characters. */
export function plainText(raw: string): string {
  return raw
    .slice(0, MAX_RAW_CHARS)
    .replace(MARKUP, " ")
    .replace(BREAKS, " ")
    .replace(INVISIBLE, "")
    .replace(HIDDEN_SELECTORS, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** At most `max` UTF-16 units, ending in "…" when cut; never splits a surrogate pair. */
export function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = max - 1;
  const last = text.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut).trimEnd()}…`;
}

/** Plain, single-line, capped text. */
export function cleanText(raw: string, max: number): string {
  return capText(plainText(raw), max);
}
