/**
 * Pure helpers for balance series: no database, so they are tested directly
 * and can run in a client component.
 */

export interface BalancePoint {
  /** UTC calendar day, "YYYY-MM-DD". */
  date: string;
  balanceCents: number;
  /**
   * True when the balance was worked out backwards from transactions instead
   * of read from a stored snapshot (or the account's current balance).
   */
  approximate: boolean;
}

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" of a date in UTC. */
export function utcDay(d: Date | number): string {
  return new Date(d).toISOString().slice(0, 10);
}

/** The UTC days from `from` to `to`, both included, oldest first. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += DAY_MS) out.push(utcDay(t));
  return out;
}

/**
 * One account's balance for every day from `from` to `today`, oldest first.
 *
 * Walking back from today: today is the account's current balance; an
 * earlier day with a snapshot takes it as stated; any other day is the next
 * later balance minus the transactions booked on that later day, and is
 * marked approximate.
 *
 * `snapshots` and `dailyNet` are keyed by day; a day with several snapshots
 * should pass the last one. `afterSnapshot` is the part of a day's net that
 * was recorded after its snapshot: the snapshot doesn't hold it, so working
 * back from one leaves it out.
 */
export function buildBalanceSeries(input: {
  currentBalanceCents: number;
  snapshots: ReadonlyMap<string, number>;
  dailyNet: ReadonlyMap<string, number>;
  afterSnapshot?: ReadonlyMap<string, number>;
  from: string;
  today: string;
}): BalancePoint[] {
  const days = daysBetween(input.from, input.today);
  const out: BalancePoint[] = new Array(days.length);
  let next = input.currentBalanceCents;
  let nextDay: string | null = null;
  let nextFromSnapshot = false;
  for (let i = days.length - 1; i >= 0; i--) {
    const day = days[i] as string;
    const snap = input.snapshots.get(day);
    let balance: number;
    let approximate: boolean;
    if (nextDay === null) {
      // Today: the current balance is newer than a snapshot taken earlier today.
      balance = input.currentBalanceCents;
      approximate = false;
    } else if (snap !== undefined) {
      balance = snap;
      approximate = false;
    } else {
      const late = nextFromSnapshot ? (input.afterSnapshot?.get(nextDay) ?? 0) : 0;
      balance = next - ((input.dailyNet.get(nextDay) ?? 0) - late);
      approximate = true;
    }
    out[i] = { date: day, balanceCents: balance, approximate };
    next = balance;
    nextFromSnapshot = nextDay !== null && snap !== undefined;
    nextDay = day;
  }
  return out;
}

export interface SeriesChange {
  fromCents: number;
  toCents: number;
  deltaCents: number;
  /** Relative change; null when the starting value is zero. */
  pct: number | null;
}

/**
 * The change over the last `days` days of a daily series: the last point
 * against the point `days` earlier (or the first, if the series is shorter).
 * Null for an empty series.
 */
export function seriesChange(
  points: readonly { balanceCents: number }[],
  days: number,
): SeriesChange | null {
  const last = points.at(-1);
  if (!last) return null;
  const first = points[Math.max(0, points.length - 1 - days)] as { balanceCents: number };
  const deltaCents = last.balanceCents - first.balanceCents;
  return {
    fromCents: first.balanceCents,
    toCents: last.balanceCents,
    deltaCents,
    pct: first.balanceCents === 0 ? null : deltaCents / Math.abs(first.balanceCents),
  };
}
