import { estimateOrderFee, matchCatalog } from "../broker-catalog";
import { savingsTax, scaleFor } from "../tax/es";
import type { Jurisdiction } from "../types";

/**
 * What changing a position costs, as a share of the amount moved: broker fees
 * and, in Spain, the tax on the gain a sale realizes. Pure, and an estimate:
 * the fee models are rough list prices, and the tax ignores other gains and
 * losses of the year. Fee models and tax brackets are in euros, so amounts in
 * another home currency are converted before either is applied.
 */

/** Used when the broker isn't in the catalog. */
export const DEFAULT_FEE_RATE = 0.0025;
const MAX_FEE_RATE = 0.02;
/** Fees are priced on an order of this share of the portfolio. */
const ORDER_SHARE = 0.05;
/** The portfolio assumed when there is no money yet, in euro cents. */
const EXAMPLE_TOTAL_CENTS = 1_000_000;
/** A gain well inside the first tax bracket, in euro cents. */
const SMALL_GAIN_CENTS = 10_000;

export interface PositionCost {
  /** Share of holdings plus new money it has today. */
  weight: number;
  /** One order, buying or selling. */
  feeRate: number;
  /** Tax on selling it, as a share of the sale. */
  taxRate: number;
}

export interface CostInput {
  brokerName: string | null;
  jurisdiction: Jurisdiction;
  /** YYYY-MM-DD. */
  today: string;
  /** What is held, at today's value; unpriced holdings are left out by the caller. */
  holdings: readonly { securityId: number; valueCents: number; unrealizedCents: number }[];
  newMoneyCents: number;
  /** Euros per unit of the currency the amounts are in; null without a rate. */
  eurRate: number | null;
}

export type CostOf = (item: { securityId: number; quoteCurrency: string }) => PositionCost;

export function positionCosts(input: CostInput): CostOf {
  const invested = input.holdings.reduce((s, h) => s + h.valueCents, 0);
  const total = invested + Math.max(0, input.newMoneyCents);
  const eur = input.eurRate !== null && input.eurRate > 0 ? input.eurRate : null;
  const order =
    total > 0 && eur === null
      ? 0
      : Math.round((total > 0 ? total * (eur as number) : EXAMPLE_TOTAL_CENTS) * ORDER_SHARE);
  const fees = input.brokerName ? (matchCatalog(input.brokerName)?.fees ?? null) : null;
  const feeRate = (foreign: boolean) =>
    fees && order > 0
      ? Math.min(MAX_FEE_RATE, estimateOrderFee(fees, order, foreign) / order)
      : DEFAULT_FEE_RATE;

  const held = new Map<number, { value: number; gain: number }>();
  for (const h of input.holdings) {
    const row = held.get(h.securityId) ?? { value: 0, gain: 0 };
    row.value += h.valueCents;
    row.gain += h.unrealizedCents;
    held.set(h.securityId, row);
  }
  const { brackets } = scaleFor(Number(input.today.slice(0, 4)));
  /** Tax on a gain, in its own currency; without a rate, at what a small gain pays. */
  const taxOn = (gain: number) => {
    if (input.jurisdiction !== "ES" || gain <= 0) return 0;
    const cents = Math.max(SMALL_GAIN_CENTS, Math.round(gain * (eur ?? 0)));
    return (gain * savingsTax(cents, brackets)) / cents;
  };

  return (item) => {
    const h = held.get(item.securityId);
    return {
      weight: h && total > 0 ? h.value / total : 0,
      feeRate: feeRate(item.quoteCurrency !== "EUR"),
      taxRate: h && h.value > 0 ? taxOn(h.gain) / h.value : 0,
    };
  };
}
