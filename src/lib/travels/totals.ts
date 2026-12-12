import "server-only";

import { converter, ensureFxRates, homeCurrencyOf } from "@/lib/accounts/balances";
import type { Travel } from "./detect";
import { type TripStats, tripStats } from "./trip-stats";

/** Every trip with its figures in the user's home currency. */
export async function tripsInHome(
  userId: number,
  travels: readonly Travel[],
): Promise<{ home: string; trips: { trip: Travel; stats: TripStats }[] }> {
  const home = await homeCurrencyOf(userId);
  const currencies = new Set(travels.flatMap((tr) => tr.transactions.map((tx) => tx.currency)));
  await ensureFxRates(currencies, home);
  const toHome = await converter(currencies, home);
  return { home, trips: travels.map((trip) => ({ trip, stats: tripStats(trip, toHome) })) };
}
