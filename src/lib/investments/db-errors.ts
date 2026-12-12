/** A table is missing: the database predates the migration that adds it. */
export function isMissingTable(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (/no such table/i.test(e.message)) return true;
  }
  return false;
}
