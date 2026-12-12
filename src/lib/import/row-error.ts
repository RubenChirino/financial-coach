/** The message keys under `import` for a row the importer skipped. */
export type RowErrorKey =
  | "rowErrorDate"
  | "rowErrorAmount"
  | "rowErrorCurrency"
  | "rowErrorColumns"
  | "rowErrorDescription";

const PREFIXES: readonly [string, RowErrorKey][] = [
  ["invalid date", "rowErrorDate"],
  ["invalid currency", "rowErrorCurrency"],
  ["expected", "rowErrorColumns"],
  ["both merchant", "rowErrorDescription"],
];

/**
 * What to tell the user about a skipped row. The parsers describe the problem
 * in English for the logs; anything else they report is about the amount.
 */
export function rowErrorKey(message: string): RowErrorKey {
  return PREFIXES.find(([p]) => message.startsWith(p))?.[1] ?? "rowErrorAmount";
}
