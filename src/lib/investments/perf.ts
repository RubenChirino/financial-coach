/**
 * Money-weighted return (XIRR). Pure.
 *
 * Flows are from the investor's side: buys and fees negative, sells and net
 * dividends positive, and today's value as a final positive flow.
 */

export interface CashFlow {
  at: number;
  cents: number;
}

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;

/** Under this much history an annualized figure would exaggerate. */
export const XIRR_MIN_DAYS = 30;

/** Days between the first and the last non-zero flow. */
export function flowSpanDays(flows: readonly CashFlow[]): number {
  const at = flows.filter((f) => f.cents !== 0).map((f) => f.at);
  return at.length < 2 ? 0 : (Math.max(...at) - Math.min(...at)) / DAY_MS;
}

function npv(flows: readonly CashFlow[], rate: number, t0: number): number {
  let sum = 0;
  for (const f of flows) sum += f.cents / (1 + rate) ** ((f.at - t0) / YEAR_MS);
  return sum;
}

/**
 * Annualized internal rate of return, or null when undefined (no sign
 * change), meaningless (under 30 days of history: an annualized figure
 * would exaggerate) or not found.
 */
export function xirr(
  flows: readonly CashFlow[],
  options: { minDays?: number } = {},
): number | null {
  const real = flows.filter((f) => f.cents !== 0);
  if (real.length < 2) return null;
  if (!real.some((f) => f.cents > 0) || !real.some((f) => f.cents < 0)) return null;
  if (flowSpanDays(real) < (options.minDays ?? XIRR_MIN_DAYS)) return null;
  const t0 = Math.min(...real.map((f) => f.at));

  // Bisection on a bracket where NPV changes sign: slower than Newton but
  // never diverges, and 200 halvings are far more precision than needed.
  let lo = -0.9999;
  let hi = 10;
  let fLo = npv(real, lo, t0);
  const fHi = npv(real, hi, t0);
  if (fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(real, mid, t0);
    if (Math.abs(fMid) < 0.5 || hi - lo < 1e-10) return mid;
    if (fLo * fMid < 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}
