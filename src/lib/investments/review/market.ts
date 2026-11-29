import type { DriftGroup, DriftLine } from "./triggers";

/**
 * Market events (S3): a VIX above 30, or the core-equity benchmark down 10%
 * in a month. They prompt a rebalance check, never a new pick of
 * instruments: are the groups inside their bands, and where should new
 * money go? Pure.
 */

/** The VIX index listing, a data proxy in the seed universe. */
export const VIX_SYMBOL = "VIX.INDX";
export const VIX_EVENT = 30;
export const BENCH_FALL = -0.1;
/** One journal entry per event day, however many reviews run. */
export const MARKET_EVENT_EVERY_MS = 24 * 3_600_000;

export interface MarketPulse {
  vix: number | null;
  /** The plan's core-equity fund, or the core-equity holding; null without either. */
  benchSymbol: string | null;
  /** Its total return over the last month, in the home currency. */
  benchM1: number | null;
}

export type MarketReason = "vix_high" | "bench_fall";

export function marketReasons(p: MarketPulse): MarketReason[] {
  const out: MarketReason[] = [];
  if (p.vix !== null && Number.isFinite(p.vix) && p.vix > VIX_EVENT) out.push("vix_high");
  if (p.benchM1 !== null && Number.isFinite(p.benchM1) && p.benchM1 <= BENCH_FALL) {
    out.push("bench_fall");
  }
  return out;
}

/** Groups below their target share, the largest gap first: where new money goes. */
export function newMoneyGroups(lines: readonly DriftLine[]): DriftGroup[] {
  return lines
    .filter((l) => l.currentBps < l.targetBps)
    .sort((a, b) => b.targetBps - b.currentBps - (a.targetBps - a.currentBps))
    .map((l) => l.group);
}
