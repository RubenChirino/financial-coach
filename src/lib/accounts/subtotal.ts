/**
 * A group of accounts in the home currency: the sum of those with a rate, and
 * how many were left out for lack of one. `cents` is null when none had a
 * rate, so nothing is shown rather than zero. Pure and client-safe.
 */
export function homeSubtotal(
  accountIds: readonly number[],
  homeCents: ReadonlyMap<number, number | null>,
): { cents: number | null; unconverted: number } {
  let cents: number | null = null;
  let unconverted = 0;
  for (const id of accountIds) {
    const c = homeCents.get(id) ?? null;
    if (c === null) unconverted++;
    else cents = (cents ?? 0) + c;
  }
  return { cents, unconverted };
}
