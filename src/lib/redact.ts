/**
 * Strips personal identifiers from text before it's sent to any LLM.
 * Applied unconditionally regardless of provider (local or cloud).
 *
 * Conservative by design — false positives (over-redaction) are acceptable;
 * false negatives (leaking PII) are not.
 */

const IBAN_RE = /\b[A-Z]{2}\d{2}[\s-]?(?:[A-Z0-9][\s-]?){11,30}\b/g;
const CARD_RE = /\b(?:\d[\s-]?){13,19}\b/g;
const PHONE_RE =
  /\b(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,4}\)?[\s-]?)?\d{3}[\s-]?\d{3,4}[\s-]?\d{0,4}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const DNI_NIE_RE = /\b[XYZ]?\d{7,8}[A-HJ-NP-TV-Z]\b/gi;
const POSTAL_RE = /\b\d{5}(?:-\d{4})?\b/g;
const LONG_DIGITS_RE = /\b\d{10,}\b/g;

declare const redactedBrand: unique symbol;

/**
 * Text that has been through `redact()`.
 *
 * Prompt builders take this type, never `string`, for anything that came from
 * a bank, a file or a transaction row, so unredacted text cannot reach a
 * prompt without a type error. `redact()` is the only constructor: a cast to
 * `Redacted` anywhere else fails `src/lib/llm/boundary.test.ts`.
 */
export type Redacted = string & { readonly [redactedBrand]: true };

function strip(input: string): string {
  return input
    .replace(IBAN_RE, "[IBAN]")
    .replace(CARD_RE, (m) => (m.replace(/\D/g, "").length >= 13 ? "[CARD]" : m))
    .replace(EMAIL_RE, "[EMAIL]")
    .replace(DNI_NIE_RE, "[ID]")
    .replace(PHONE_RE, (m) => (m.replace(/\D/g, "").length >= 9 ? "[PHONE]" : m))
    .replace(POSTAL_RE, "[POSTAL]")
    .replace(LONG_DIGITS_RE, "[NUM]");
}

/**
 * Redact `input`, optionally truncating it to `maxLength` characters.
 *
 * Truncation happens after redaction (cutting first could split an IBAN so
 * the pattern no longer matches) and the result is redacted again, because a
 * cut can turn a non-match into a match ("12345678ZA" is not a DNI, its
 * prefix "12345678Z" is).
 */
export function redact(input: string | null | undefined, maxLength?: number): Redacted {
  if (!input) return "" as Redacted;
  let out = strip(input);
  if (maxLength != null && out.length > maxLength) out = strip(out.slice(0, maxLength));
  return out as Redacted;
}

/** ISO 6166 check digit (Luhn over the letters-as-numbers expansion). */
function isIsin(s: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(s)) return false;
  let digits = "";
  for (const ch of s) digits += /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const ISIN_TOKEN_RE = /\b[A-Z]{2}[A-Z0-9]{9}\d\b/g;
/** A number that belongs to an amount: next to a decimal or grouping mark and more digits. */
const IN_AMOUNT_RE = /\d[.,]\d/;
/**
 * A postal code in an address: five digits followed by a place name
 * ("28001 Madrid", "80331 München"), not by a currency code or a unit.
 */
const ADDRESS_POSTAL_RE = /\b\d{5}(?:-\d{4})?(?=\s+[A-ZÀ-Ý][a-zà-ÿ])/g;

/**
 * Redact a document the user uploaded to be read for its figures, such as a
 * broker's trade confirmation. It masks the same identifiers as `redact`,
 * with two exceptions that would otherwise destroy what the document is
 * read for:
 *
 *  - A valid ISIN (it identifies a security, not a person) is kept. Without
 *    this the IBAN pattern swallows it together with the words after it.
 *  - Five digits are masked as a postal code only when they read as one (a
 *    place name follows), not when they are part of an amount ("12500.00")
 *    or a quantity.
 *
 * Every other pattern (IBAN, card, email, DNI/NIE, phone, long digit runs)
 * applies unchanged, so account and order numbers still go.
 */
export function redactDocument(input: string | null | undefined, maxLength?: number): Redacted {
  if (!input) return "" as Redacted;
  const kept: string[] = [];
  // Letters-only placeholders: no redaction pattern matches them.
  const hold = (isin: string) => {
    const tag = `\u0001${String.fromCharCode(97 + (kept.length % 26)).repeat(1 + Math.floor(kept.length / 26))}\u0001`;
    kept.push(isin);
    return tag;
  };
  let out = input.replace(ISIN_TOKEN_RE, (m) => (isIsin(m) ? hold(m) : m));
  out = out
    .replace(IBAN_RE, "[IBAN]")
    .replace(CARD_RE, (m) => (m.replace(/\D/g, "").length >= 13 ? "[CARD]" : m))
    .replace(EMAIL_RE, "[EMAIL]")
    .replace(DNI_NIE_RE, "[ID]")
    .replace(PHONE_RE, (m) =>
      m.replace(/\D/g, "").length >= 9 && !IN_AMOUNT_RE.test(m) ? "[PHONE]" : m,
    )
    .replace(ADDRESS_POSTAL_RE, "[POSTAL]")
    .replace(LONG_DIGITS_RE, "[NUM]");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the placeholder delimiter.
  out = out.replace(/\u0001([a-z]+)\u0001/g, (_, tag: string) => {
    const index = (tag.length - 1) * 26 + (tag.charCodeAt(0) - 97);
    return kept[index] ?? "";
  });
  if (maxLength != null && out.length > maxLength) {
    out = redactDocument(out.slice(0, maxLength));
  }
  return out as Redacted;
}

export interface RedactedTransaction {
  date: string;
  amount: number;
  currency: string;
  merchant: Redacted;
  category: string | null;
}
