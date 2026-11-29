/**
 * Turns what the user typed in the buy or sell dialog into ledger amounts.
 * Pure and client-safe, so the dialog's preview and the server agree.
 *
 * The amount field is the GROSS trade value in the home currency (before
 * fees). With "amount includes fees" ticked it is what the bank account
 * moved instead: total debited on a buy, net received on a sell.
 */
import { UNITS_SCALE } from "./types";

export interface TradeInput {
  side: "buy" | "sell";
  /** Decimal units, when typed. */
  units?: number;
  /** Home-currency cents, when typed. */
  amountCents?: number;
  amountIncludesFees?: boolean;
  feesCents: number;
  /** Price per unit in the quote currency (typed or resolved). */
  price?: number;
  /** Home currency per unit of the quote currency. */
  fx: number;
}

export type TradeResult =
  | {
      ok: true;
      unitsE8: number;
      grossCents: number;
      price: number;
      /** True when the price was derived from amount ÷ units rather than given. */
      priceImplied: boolean;
    }
  | {
      ok: false;
      error: "missing_units_or_amount" | "missing_price" | "fees_exceed_amount" | "too_small";
    };

export function computeTrade(input: TradeInput): TradeResult {
  const { side, units, amountCents, feesCents, price, fx } = input;
  if (units === undefined && amountCents === undefined) {
    return { ok: false, error: "missing_units_or_amount" };
  }
  let gross: number | undefined;
  if (amountCents !== undefined) {
    gross = input.amountIncludesFees
      ? side === "buy"
        ? amountCents - feesCents
        : amountCents + feesCents
      : amountCents;
    if (gross <= 0) return { ok: false, error: "fees_exceed_amount" };
  }

  if (units !== undefined && gross !== undefined) {
    const unitsE8 = Math.round(units * UNITS_SCALE);
    if (unitsE8 <= 0) return { ok: false, error: "too_small" };
    return {
      ok: true,
      unitsE8,
      grossCents: gross,
      price: gross / 100 / ((unitsE8 / UNITS_SCALE) * fx),
      priceImplied: true,
    };
  }

  if (price === undefined || !(price > 0)) return { ok: false, error: "missing_price" };

  if (units !== undefined) {
    const unitsE8 = Math.round(units * UNITS_SCALE);
    const grossCents = Math.round((unitsE8 / UNITS_SCALE) * price * fx * 100);
    if (unitsE8 <= 0 || grossCents <= 0) return { ok: false, error: "too_small" };
    return { ok: true, unitsE8, grossCents, price, priceImplied: false };
  }

  // Amount only: units follow from the price. Round down so the stored units
  // never cost more than the amount typed.
  const grossCents = gross as number;
  const unitsE8 = Math.floor((grossCents / 100 / (price * fx)) * UNITS_SCALE);
  if (unitsE8 <= 0) return { ok: false, error: "too_small" };
  return { ok: true, unitsE8, grossCents, price, priceImplied: false };
}

/** Decimal units from `units_e8`, for display and inputs. */
export function unitsFromE8(unitsE8: number): number {
  return unitsE8 / UNITS_SCALE;
}
