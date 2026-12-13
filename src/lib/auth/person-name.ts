/**
 * A person's name as it is stored and measured: NFC, trimmed, inner runs of
 * white space made one space. The server's `PersonNameSchema` and the forms
 * that check a name before sending it use this, so a name typed with
 * combining accents counts the same in both.
 */
export const PERSON_NAME_MAX = 40;

export function normalizePersonName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}
